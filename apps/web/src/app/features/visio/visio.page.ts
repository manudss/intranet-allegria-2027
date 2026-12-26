import { Component, ElementRef, signal, viewChild } from '@angular/core';
import { configuredJitsiOrigin, hasJitsiInvitations } from '../../core/runtime-config';
import { openMeetingFrame } from './meeting-frame';

@Component({
  selector: 'alegria-visio-page',
  standalone: true,
  template: `<main>
    <h1>Visio Alegria</h1>
    @if (origin) {
      <button type="button" (click)="start()" [disabled]="loading()">Ouvrir un salon</button>
      @if (invitationsEnabled) {
      <form (submit)="join($event, code.value)">
        <label for="visio-code">Code de salon</label>
        <input #code id="visio-code" type="text" maxlength="128" autocomplete="off" spellcheck="false">
        <button type="submit" [disabled]="loading()">Rejoindre</button>
      </form>
      }
      @if (invitation()) {
        <p>Code valable 30 minutes pour un autre membre de l’équipe autorisé :</p>
        <input aria-label="Code à transmettre" [value]="invitation()" readonly>
      }
      @if (loading()) { <p role="status">Préparation du salon…</p> }
      @if (error()) { <p role="alert">{{ error() }}</p> }
      <div #room class="room"></div>
    } @else { <p>La visio n’est pas encore activée.</p> }
  </main>`,
  styles: [`.room:not(:empty) { margin-top: 1rem; min-height: 65vh; }`],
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
