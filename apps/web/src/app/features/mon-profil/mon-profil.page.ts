import { Component, OnInit, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';

type Profile = { firstName: string; lastName: string; phone: string | null; email: string | null };

/** Profil personnel du bénévole connecté : téléphone et email modifiables. */
@Component({
  selector: 'app-mon-profil',
  standalone: true,
  imports: [FormsModule],
  template: `
    <section class="page prof">
      <h1>Mon profil</h1>
      <p class="intro">Gardez vos coordonnées à jour : la coordination s’en sert pour vous joindre.</p>
      @if (message(); as m) { <p class="prof-msg" [class.prof-err]="m.kind === 'error'" role="status">{{ m.text }}</p> }
      @if (profile(); as p) {
        <form class="prof-form" (ngSubmit)="save()">
          <label>Prénom <input name="fn" [(ngModel)]="p.firstName" required autocomplete="given-name" /></label>
          <label>Nom <input name="ln" [(ngModel)]="p.lastName" required autocomplete="family-name" /></label>
          <label>Téléphone <input name="ph" [(ngModel)]="p.phone" autocomplete="tel" /></label>
          <label>Email de contact <input type="email" name="em" [(ngModel)]="p.email" autocomplete="email" /></label>
          <button type="submit" [disabled]="busy()">Enregistrer</button>
        </form>
      } @else if (missing()) {
        <p>Aucune fiche bénévole n’est liée à votre compte. Demandez à un administrateur de la lier.</p>
      }
    </section>
  `,
  styles: `
    .prof-form { display: grid; gap: .75rem; max-width: 28rem; }
    .prof-form label { display: grid; gap: .25rem; }
    .prof-msg { padding: .5rem .75rem; border-radius: .5rem; background: #e8f5ec; }
    .prof-name { font-weight: 600; margin: 0; }
    .prof-hint { margin: 0; color: #666; font-size: .875rem; }
    .prof-err { background: #fdecea; }
  `,
})
export class MonProfilPage implements OnInit {
  private readonly http = inject(HttpClient);
  protected readonly profile = signal<Profile | null>(null);
  protected readonly missing = signal(false);
  protected readonly busy = signal(false);
  protected readonly message = signal<{ kind: 'ok' | 'error'; text: string } | null>(null);

  ngOnInit(): void {
    this.http.get<Profile>('/api/me/volunteer').subscribe({
      next: (p) => this.profile.set({ firstName: p.firstName, lastName: p.lastName, phone: p.phone, email: p.email }),
      error: () => this.missing.set(true),
    });
  }

  protected save(): void {
    const p = this.profile();
    if (!p) return;
    this.busy.set(true);
    this.http.patch('/api/me/volunteer', { firstName: p.firstName, lastName: p.lastName, phone: p.phone, email: p.email }).subscribe({
      next: () => { this.busy.set(false); this.message.set({ kind: 'ok', text: 'Profil enregistré.' }); },
      error: (e) => { this.busy.set(false); this.message.set({ kind: 'error', text: e?.error?.message ? String(e.error.message) : 'Enregistrement impossible.' }); },
    });
  }
}
