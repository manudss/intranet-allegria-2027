import { Component, OnInit, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { TuiNotification } from '@taiga-ui/core';
import { SHARED_IMPORTS } from '../../shared/shared-imports';

type Profile = { firstName: string; lastName: string; phone: string | null; email: string | null };

/** Profil personnel du bénévole connecté : téléphone et email modifiables. */
@Component({
  selector: 'app-mon-profil',
  standalone: true,
  imports: [TuiNotification, ...SHARED_IMPORTS],
  template: `
    <app-page-layout title="Mon profil" description="Gardez vos coordonnées à jour : la coordination s’en sert pour vous joindre.">
      @if (message(); as m) {
        <div tuiNotification [appearance]="m.kind === 'error' ? 'negative' : 'positive'" role="status">{{ m.text }}</div>
      }
      @if (profile(); as p) {
        <form class="prof-form" (ngSubmit)="save()">
          <tui-textfield iconStart="@tui.user">
            <label for="mp-prenom" tuiLabel>Prénom</label>
            <input tuiInput id="mp-prenom" name="fn" [(ngModel)]="p.firstName" required autocomplete="given-name" />
          </tui-textfield>
          <tui-textfield iconStart="@tui.user">
            <label for="mp-nom" tuiLabel>Nom</label>
            <input tuiInput id="mp-nom" name="ln" [(ngModel)]="p.lastName" required autocomplete="family-name" />
          </tui-textfield>
          <tui-textfield iconStart="@tui.phone">
            <label for="mp-tel" tuiLabel>Téléphone</label>
            <input tuiInput id="mp-tel" name="ph" [(ngModel)]="p.phone" autocomplete="tel" />
          </tui-textfield>
          <tui-textfield iconStart="@tui.mail">
            <label for="mp-email" tuiLabel>E-mail de contact</label>
            <input tuiInput id="mp-email" type="email" name="em" [(ngModel)]="p.email" autocomplete="email" />
          </tui-textfield>
          <button tuiButton type="submit" [disabled]="busy()">Enregistrer</button>
        </form>
      } @else if (missing()) {
        <p>Aucune fiche bénévole n’est liée à votre compte. Demandez à un administrateur de la lier.</p>
      }
    </app-page-layout>
  `,
  styles: `
    .prof-form { display: grid; gap: 1rem; max-width: 28rem; }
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
