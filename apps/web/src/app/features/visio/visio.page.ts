import { Component, ElementRef, signal, viewChild } from '@angular/core';
import { configuredJitsiOrigin, hasJitsiInvitations } from '../../core/runtime-config';
import { openMeetingFrame } from './meeting-frame';

@Component({
  selector: 'alegria-visio-page',
  standalone: true,
  template: `<main>
    <h1>Visio Alegria</h1>
    @if (origin) {
      <button class="primary" type="button" (click)="start()" [disabled]="loading()">Ouvrir un salon</button>
      @if (invitationsEnabled) {
      <form class="join" (submit)="join($event, code.value)">
        <label for="visio-code">Code de salon</label>
        <div class="join-fields">
          <input #code id="visio-code" type="text" maxlength="128" autocomplete="off" spellcheck="false" required>
          <button type="submit" [disabled]="loading()">Rejoindre</button>
        </div>
      </form>
      }
      @if (invitation()) {
        <div class="invitation">
          <label for="visio-invitation">Code à transmettre</label>
          <input id="visio-invitation" [value]="invitation()" aria-describedby="visio-invitation-help" readonly>
          <small id="visio-invitation-help">Valable 30 minutes pour un autre membre de l’équipe autorisé.</small>
        </div>
      }
      @if (loading()) { <p role="status">Préparation du salon…</p> }
      @if (error()) { <p role="alert">{{ error() }}</p> }
      <div #room class="room"></div>
    } @else { <p>La visio n’est pas encore activée.</p> }
  </main>`,
  styles: [`
    main { max-width: 72rem; padding: 1rem; margin-inline: auto; color: var(--tui-text-primary, #221a1f); }
    h1 { margin-block: 0 1.25rem; }
    .join, .invitation { display: grid; gap: .5rem; margin-block: 1rem; max-width: 32rem; }
    .join-fields { display: flex; gap: .5rem; flex-wrap: wrap; }
    .join-fields input { flex: 1 1 12rem; min-width: 0; }
    button, input { box-sizing: border-box; color: inherit; font: inherit; padding: .55rem .8rem;
      border: 1px solid var(--tui-border-normal, #a39aa0); border-radius: .4rem; background: var(--tui-background-base, #fff); }
    button { cursor: pointer; }
    button:disabled { cursor: wait; opacity: .65; }
    button.primary { color: var(--tui-text-primary-on-accent-1, #fff); background: var(--tui-background-accent-1, #a21a46); border-color: transparent; }
    .room:not(:empty) { margin-top: 1rem; min-height: 65vh; }
  `],
})
export class VisioPage {
  protected readonly origin = configuredJitsiOrigin();
  protected readonly invitationsEnabled = hasJitsiInvitations();
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly invitation = signal<string | null>(null);
  private readonly room = viewChild<ElementRef<HTMLElement>>('room');

  protected join(event: SubmitEvent, input: string): void {
    event.preventDefault();
    const code = input.trim();
    if (code && this.invitationsEnabled) void this.start(code);
  }

  protected async start(code?: string): Promise<void> {
    const destination = this.room()?.nativeElement;
    if (!destination || !this.origin || this.loading()) return;
    this.loading.set(true);
    this.error.set('');
    this.invitation.set(null);
    try { this.invitation.set(await openMeetingFrame(destination, window.location.origin, this.origin, fetch, code)); }
    catch (error) { this.error.set(error instanceof Error ? error.message : 'La visio est indisponible.'); }
    finally { this.loading.set(false); }
  }
}
