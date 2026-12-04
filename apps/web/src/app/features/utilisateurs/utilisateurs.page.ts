import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { MODULE_LABELS } from '../../core/route-modules';

type AdminUser = {
  id: number;
  email: string;
  isActive: boolean;
  volunteerId: number | null;
  volunteerName: string | null;
  roles: string[];
};
type RoleOpt = { id: number; code: string; label: string };
type Linkable = { id: number; firstName: string; lastName: string };
type AccessRequest = {
  id: number;
  userId: number;
  email: string;
  name: string | null;
  module: string;
  level: string;
  pagePath: string | null;
  reason: string | null;
  status: string;
  decision: string | null;
  decisionRole: string | null;
  suggestedRoles: { code: string; label: string }[];
};

/**
 * Page Utilisateurs (ADMIN) : créer ou désactiver un compte, le lier à une fiche bénévole, cocher
 * ses rôles, et traiter les demandes d'accès (droit seul sans date de fin, ou rôle proposé).
 * Aucun e-mail n'est envoyé.
 */
@Component({
  selector: 'app-utilisateurs',
  standalone: true,
  imports: [FormsModule],
  template: `
    <section class="page usr">
      <h1>Utilisateurs</h1>
      <p class="intro">
        Créez ou désactivez un compte, liez-le à une fiche bénévole et cochez ses rôles. Les droits
        précis se règlent dans Paramètres et rôles. Un rôle ajouté ou retiré s’applique à la
        prochaine connexion de la personne.
      </p>

      <nav class="usr-tabs" role="tablist" aria-label="Sections">
        <button type="button" role="tab" [class.active]="tab() === 'users'" [attr.aria-selected]="tab() === 'users'" (click)="tab.set('users')">Utilisateurs</button>
        <button type="button" role="tab" [class.active]="tab() === 'requests'" [attr.aria-selected]="tab() === 'requests'" (click)="tab.set('requests')">
          Demandes d’accès @if (requests().length) { ({{ requests().length }}) }
        </button>
      </nav>

      @if (message(); as m) {
        <p class="usr-msg" [class.usr-err]="m.kind === 'error'" role="status">{{ m.text }}</p>
      }

      @if (tab() === 'users') {
        <div class="usr-bar">
          <input type="search" placeholder="Rechercher (email, nom)" [ngModel]="filter()" (ngModelChange)="filter.set($event)" aria-label="Rechercher un utilisateur" />
          <button type="button" (click)="creating.set(!creating())">{{ creating() ? 'Annuler' : 'Créer un compte' }}</button>
        </div>

        @if (creating()) {
          <form class="usr-card" (ngSubmit)="create()">
            <label>Email <input type="email" name="email" [(ngModel)]="newEmail" required /></label>
            <label>Mot de passe provisoire (10 caractères au moins) <input type="text" name="pwd" [(ngModel)]="newPassword" minlength="10" required autocomplete="off" /></label>
            <p class="usr-hint">Communiquez-le à la personne vous-même : aucun e-mail n’est envoyé.</p>
            <button type="submit" [disabled]="busy()">Créer</button>
          </form>
        }

        <ul class="usr-list">
          @for (u of filtered(); track u.id) {
            <li class="usr-card" [class.usr-off]="!u.isActive">
              <div class="usr-head">
                <div>
                  <strong>{{ u.volunteerName || u.email }}</strong>
                  <span class="usr-sub">{{ u.email }} · {{ u.isActive ? 'Actif' : 'Désactivé' }}</span>
                  <span class="usr-sub">{{ u.roles.length ? u.roles.join(', ') : 'Aucun rôle' }}</span>
                </div>
                <button type="button" (click)="toggle(u.id)">{{ open() === u.id ? 'Fermer' : 'Modifier' }}</button>
              </div>
              @if (open() === u.id) {
                <fieldset class="usr-roles">
                  <legend>Rôles</legend>
                  @for (r of roles(); track r.id) {
                    <label class="usr-check">
                      <input type="checkbox" [checked]="u.roles.includes(r.code)" [disabled]="busy()" (change)="setRole(u, r, $any($event.target).checked)" />
                      {{ r.label }}
                    </label>
                  }
                </fieldset>

                <div class="usr-link">
                  <strong>Fiche bénévole</strong>
                  @if (u.volunteerId) {
                    <span>{{ u.volunteerName }}</span>
                    <button type="button" [disabled]="busy()" (click)="link(u, null)">Délier</button>
                  } @else {
                    <span class="usr-sub">Aucune fiche liée</span>
                    <input type="search" placeholder="Nom de la fiche à lier" [ngModel]="volQuery()" (ngModelChange)="searchVolunteers($event)" aria-label="Chercher une fiche bénévole" />
                    @for (v of linkable(); track v.id) {
                      <button type="button" class="usr-pick" [disabled]="busy()" (click)="link(u, v.id)">{{ v.firstName }} {{ v.lastName }}</button>
                    }
                  }
                </div>

                <button type="button" [disabled]="busy()" (click)="setActive(u, !u.isActive)">{{ u.isActive ? 'Désactiver le compte' : 'Réactiver le compte' }}</button>
              }
            </li>
          } @empty {
            <li class="usr-sub">Aucun utilisateur.</li>
          }
        </ul>
      } @else {
        @for (r of requests(); track r.id) {
          <article class="usr-card">
            <strong>{{ r.name || r.email }} demande : {{ moduleLabel(r.module) }}</strong>
            <span class="usr-sub">{{ r.email }}@if (r.pagePath) { · page {{ r.pagePath }} }</span>
            @if (r.reason) { <p>Motif : {{ r.reason }}</p> }
            <div class="usr-actions">
              <button type="button" [disabled]="busy()" (click)="approveOverride(r)">Accorder ce droit seul (sans date de fin)</button>
              @for (role of r.suggestedRoles; track role.code) {
                <button type="button" [disabled]="busy()" (click)="approveRole(r, role.code)">Ajouter le rôle {{ role.label }}</button>
              }
              <button type="button" [disabled]="busy()" (click)="refuse(r)">Refuser</button>
            </div>
          </article>
        } @empty {
          <p class="usr-sub">Aucune demande en attente.</p>
        }
        <p class="usr-hint">Aucun e-mail n’est envoyé : la personne voit son accès à sa prochaine visite.</p>
      }
    </section>
  `,
  styles: `
    .usr-tabs { display: flex; gap: .5rem; margin: 1rem 0; }
    .usr-tabs button.active { font-weight: 700; text-decoration: underline; }
    .usr-bar { display: flex; gap: .75rem; flex-wrap: wrap; margin-bottom: 1rem; }
    .usr-list { list-style: none; padding: 0; display: grid; gap: .75rem; }
    .usr-card { border: 1px solid var(--tui-border-normal, #ddd); border-radius: .75rem; padding: 1rem; display: grid; gap: .5rem; }
    .usr-off { opacity: .7; }
    .usr-head { display: flex; justify-content: space-between; gap: 1rem; align-items: flex-start; }
    .usr-head > div { display: grid; gap: .15rem; }
    .usr-sub, .usr-hint { color: var(--tui-text-secondary, #666); font-size: .875rem; }
    .usr-roles { border: 0; padding: 0; display: flex; flex-wrap: wrap; gap: .5rem 1.25rem; }
    .usr-check { display: inline-flex; gap: .4rem; align-items: center; }
    .usr-link { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; }
    .usr-actions { display: flex; flex-wrap: wrap; gap: .5rem; }
    .usr-msg { padding: .5rem .75rem; border-radius: .5rem; background: #e8f5ec; }
    .usr-err { background: #fdecea; }
  `,
})
export class UtilisateursPage implements OnInit {
  private readonly http = inject(HttpClient);

  protected readonly tab = signal<'users' | 'requests'>('users');
  protected readonly users = signal<AdminUser[]>([]);
  protected readonly roles = signal<RoleOpt[]>([]);
  protected readonly requests = signal<AccessRequest[]>([]);
  protected readonly filter = signal('');
  protected readonly open = signal<number | null>(null);
  protected readonly creating = signal(false);
  protected readonly busy = signal(false);
  protected readonly message = signal<{ kind: 'ok' | 'error'; text: string } | null>(null);
  protected readonly volQuery = signal('');
  protected readonly linkable = signal<Linkable[]>([]);
  protected newEmail = '';
  protected newPassword = '';

  protected readonly filtered = computed(() => {
    const q = this.filter().trim().toLowerCase();
    return this.users().filter(
      (u) => !q || u.email.toLowerCase().includes(q) || (u.volunteerName ?? '').toLowerCase().includes(q),
    );
  });

  ngOnInit(): void {
    this.reload();
    this.http.get<RoleOpt[]>('/api/roles').subscribe((r) => this.roles.set(r));
  }

  protected moduleLabel(code: string): string {
    return MODULE_LABELS[code] ?? code;
  }

  private reload(): void {
    this.http.get<AdminUser[]>('/api/users/admin/list').subscribe({
      next: (u) => this.users.set(u),
      error: () => this.fail('Impossible de charger les utilisateurs.'),
    });
    this.http.get<AccessRequest[]>('/api/access/requests').subscribe({
      next: (r) => this.requests.set(r),
      error: () => this.requests.set([]),
    });
  }

  private ok(text: string): void {
    this.message.set({ kind: 'ok', text });
    this.reload();
  }
  private fail(text: string): void {
    this.message.set({ kind: 'error', text });
  }
  private run(request: import('rxjs').Observable<unknown>, success: string, error: string): void {
    this.busy.set(true);
    request.subscribe({
      next: () => { this.busy.set(false); this.ok(success); },
      error: (e) => { this.busy.set(false); this.fail(e?.error?.message ? String(e.error.message) : error); },
    });
  }

  protected toggle(id: number): void {
    this.open.set(this.open() === id ? null : id);
    this.volQuery.set('');
    this.linkable.set([]);
  }

  protected create(): void {
    const email = this.newEmail.trim();
    if (!email || this.newPassword.length < 10) return this.fail('Email et mot de passe (10 caractères au moins) requis.');
    this.run(this.http.post('/api/users', { email, password: this.newPassword }), 'Compte créé.', 'Création impossible (email déjà utilisé ?).');
    this.newEmail = '';
    this.newPassword = '';
    this.creating.set(false);
  }

  protected setActive(u: AdminUser, isActive: boolean): void {
    this.run(this.http.patch(`/api/users/${u.id}`, { isActive }), isActive ? 'Compte réactivé.' : 'Compte désactivé.', 'Changement impossible.');
  }

  protected setRole(u: AdminUser, role: RoleOpt, checked: boolean): void {
    const url = `/api/roles/users/${u.id}/${role.id}`;
    this.run(checked ? this.http.post(url, {}) : this.http.delete(url), checked ? 'Rôle ajouté.' : 'Rôle retiré.', 'Changement de rôle impossible.');
  }

  protected searchVolunteers(q: string): void {
    this.volQuery.set(q);
    if (q.trim().length < 2) return this.linkable.set([]);
    this.http.get<Linkable[]>('/api/users/admin/volunteers', { params: { q } }).subscribe((v) => this.linkable.set(v));
  }

  protected link(u: AdminUser, volunteerId: number | null): void {
    this.run(this.http.put(`/api/users/${u.id}/volunteer`, { volunteerId }), volunteerId ? 'Fiche liée.' : 'Fiche déliée.', 'Lien impossible.');
    this.volQuery.set('');
    this.linkable.set([]);
  }

  protected approveOverride(r: AccessRequest): void {
    this.run(this.http.post(`/api/access/requests/${r.id}/approve-override`, {}), 'Droit accordé, sans date de fin.', 'Action impossible.');
  }
  protected approveRole(r: AccessRequest, roleCode: string): void {
    this.run(this.http.post(`/api/access/requests/${r.id}/approve-role`, { roleCode }), 'Rôle ajouté (appliqué à la prochaine connexion).', 'Action impossible.');
  }
  protected refuse(r: AccessRequest): void {
    this.run(this.http.post(`/api/access/requests/${r.id}/refuse`, {}), 'Demande refusée.', 'Action impossible.');
  }
}
