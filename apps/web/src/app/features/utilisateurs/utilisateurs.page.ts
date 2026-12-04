import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { MODULE_LABELS } from '../../core/route-modules';

type Person = {
  volunteerId: number | null;
  userId: number | null;
  name: string | null;
  email: string | null;
  hasAccount: boolean;
  isActive: boolean | null;
  roles: string[];
};
type Application = {
  id: number;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  missionsOfInterest: string[] | null;
  availability: string | null;
  motivation: string | null;
};
type Created = { volunteerId?: number; userId: number | null; provisionalPassword: string | null };
type RoleOpt = { id: number; code: string; label: string };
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
        Cherchez un bénévole pour lui donner des rôles ou un droit précis, ajoutez un nouveau bénévole, validez les candidatures du site public. Les droits
        précis se règlent dans Paramètres et rôles. Un rôle ajouté ou retiré s’applique à la
        prochaine connexion de la personne.
      </p>

      <nav class="usr-tabs" role="tablist" aria-label="Sections">
        <button type="button" role="tab" [class.active]="tab() === 'users'" [attr.aria-selected]="tab() === 'users'" (click)="tab.set('users')">Utilisateurs</button>
        <button type="button" role="tab" [class.active]="tab() === 'applications'" [attr.aria-selected]="tab() === 'applications'" (click)="tab.set('applications')">
          Candidatures bénévoles @if (applications().length) { ({{ applications().length }}) }
        </button>
        <button type="button" role="tab" [class.active]="tab() === 'requests'" [attr.aria-selected]="tab() === 'requests'" (click)="tab.set('requests')">
          Demandes d’accès @if (requests().length) { ({{ requests().length }}) }
        </button>
      </nav>

      @if (message(); as m) {
        <p class="usr-msg" [class.usr-err]="m.kind === 'error'" role="status">{{ m.text }}</p>
      }

      @if (created(); as c) {
        <p class="usr-msg" role="status">
          Compte créé pour {{ c.email }}.
          @if (c.password) { Mot de passe provisoire (à communiquer vous-même, affiché une seule fois) : <code>{{ c.password }}</code> }
          @else { Cet email avait déjà un compte : il a été lié, son mot de passe n’a pas changé. }
          Rôle donné : Animateur.
        </p>
      }

      @if (tab() === 'users') {
        <div class="usr-bar">
          <input type="search" placeholder="Chercher un bénévole (nom, email)" [ngModel]="query()" (ngModelChange)="search($event)" aria-label="Chercher un bénévole ou un compte" />
          <button type="button" (click)="adding.set(!adding())">{{ adding() ? 'Annuler' : 'Ajouter un bénévole' }}</button>
        </div>

        @if (adding()) {
          <form class="usr-card" (ngSubmit)="addVolunteer()">
            <label>Prénom <input name="fn" [(ngModel)]="newFirst" required /></label>
            <label>Nom <input name="ln" [(ngModel)]="newLast" required /></label>
            <label>Email <input type="email" name="em" [(ngModel)]="newEmail" /></label>
            <label>Téléphone <input name="ph" [(ngModel)]="newPhone" /></label>
            <label class="usr-check"><input type="checkbox" name="acc" [(ngModel)]="newAccount" /> Créer aussi son compte (rôle Animateur, email nécessaire)</label>
            <p class="usr-hint">Aucun e-mail n’est envoyé : le mot de passe provisoire s’affiche ici une fois.</p>
            <button type="submit" [disabled]="busy()">Ajouter</button>
          </form>
        }

        <p class="usr-sub">{{ people().length }} résultat(s){{ query().trim() ? '' : ' (les 50 premiers, utilisez la recherche)' }}</p>
        <ul class="usr-list">
          @for (p of people(); track (p.volunteerId ?? 0) + '-' + (p.userId ?? 0)) {
            <li class="usr-card" [class.usr-off]="p.isActive === false">
              <div class="usr-head">
                <div>
                  <strong>{{ p.name || p.email }}</strong>
                  <span class="usr-sub">{{ p.email || 'Pas d’email' }} · {{ !p.hasAccount ? 'Pas de compte' : p.isActive ? 'Compte actif' : 'Compte désactivé' }}</span>
                  <span class="usr-sub">{{ p.roles.length ? p.roles.join(', ') : 'Aucun rôle' }}</span>
                </div>
                <button type="button" (click)="toggle(key(p))">{{ open() === key(p) ? 'Fermer' : 'Gérer les droits' }}</button>
              </div>
              @if (open() === key(p)) {
                @if (!p.hasAccount && p.volunteerId) {
                  <div class="usr-link">
                    <input type="email" placeholder="Email du compte" [ngModel]="accountEmail() || p.email || ''" (ngModelChange)="accountEmail.set($event)" aria-label="Email du compte" />
                    <button type="button" [disabled]="busy()" (click)="createAccount(p)">Créer le compte (rôle Animateur)</button>
                  </div>
                } @else if (p.userId) {
                  <fieldset class="usr-roles">
                    <legend>Rôles</legend>
                    @for (r of roles(); track r.id) {
                      <label class="usr-check">
                        <input type="checkbox" [checked]="p.roles.includes(r.code)" [disabled]="busy()" (change)="setRole(p, r, $any($event.target).checked)" />
                        {{ r.label }}
                      </label>
                    }
                  </fieldset>
                  <div class="usr-link">
                    <strong>Droit en plus (exception, sans date de fin)</strong>
                    <select [ngModel]="grantModule()" (ngModelChange)="grantModule.set($event)" aria-label="Module">
                      <option value="">Choisir un module</option>
                      @for (m of moduleCodes; track m) { <option [value]="m">{{ moduleLabel(m) }}</option> }
                    </select>
                    <select [ngModel]="grantLevel()" (ngModelChange)="grantLevel.set($event)" aria-label="Niveau">
                      <option value="VIEW">Voir</option>
                      <option value="EDIT">Modifier</option>
                      <option value="MANAGE">Gérer</option>
                    </select>
                    <button type="button" [disabled]="busy() || !grantModule()" (click)="grant(p)">Accorder</button>
                  </div>
                  <button type="button" [disabled]="busy()" (click)="setActive(p, !p.isActive)">{{ p.isActive ? 'Désactiver le compte' : 'Réactiver le compte' }}</button>
                }
              }
            </li>
          } @empty {
            <li class="usr-sub">Aucun résultat.</li>
          }
        </ul>
      } @else if (tab() === 'applications') {
        @for (a of applications(); track a.id) {
          <article class="usr-card">
            <strong>{{ a.firstName }} {{ a.lastName }}</strong>
            <span class="usr-sub">{{ a.email }} · {{ a.phone }}</span>
            @if (a.missionsOfInterest?.length) { <span class="usr-sub">Missions : {{ a.missionsOfInterest!.join(', ') }}</span> }
            @if (a.availability) { <span class="usr-sub">Disponibilités : {{ a.availability }}</span> }
            @if (a.motivation) { <p>{{ a.motivation }}</p> }
            <div class="usr-actions">
              <button type="button" [disabled]="busy()" (click)="approveApplication(a)">Valider (fiche, compte, rôle Animateur)</button>
              <button type="button" [disabled]="busy()" (click)="rejectApplication(a)">Refuser</button>
            </div>
          </article>
        } @empty {
          <p class="usr-sub">Aucune candidature en attente.</p>
        }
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
    .usr-bar input { min-width: 16rem; }
  `,
})
export class UtilisateursPage implements OnInit {
  private readonly http = inject(HttpClient);

  protected readonly tab = signal<'users' | 'applications' | 'requests'>('users');
  protected readonly people = signal<Person[]>([]);
  protected readonly roles = signal<RoleOpt[]>([]);
  protected readonly requests = signal<AccessRequest[]>([]);
  protected readonly applications = signal<Application[]>([]);
  protected readonly query = signal('');
  protected readonly open = signal<string | null>(null);
  protected readonly adding = signal(false);
  protected readonly busy = signal(false);
  protected readonly message = signal<{ kind: 'ok' | 'error'; text: string } | null>(null);
  protected readonly created = signal<{ email: string; password: string | null } | null>(null);
  protected readonly accountEmail = signal('');
  protected readonly grantModule = signal('');
  protected readonly grantLevel = signal('VIEW');
  protected readonly moduleCodes = Object.keys(MODULE_LABELS);
  protected newFirst = '';
  protected newLast = '';
  protected newEmail = '';
  protected newPhone = '';
  protected newAccount = true;
  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  ngOnInit(): void {
    this.reload();
    this.http.get<RoleOpt[]>('/api/roles').subscribe((r) => this.roles.set(r));
  }

  protected moduleLabel(code: string): string {
    return MODULE_LABELS[code] ?? code;
  }
  protected key(p: Person): string {
    return `${p.volunteerId ?? 0}-${p.userId ?? 0}`;
  }

  protected search(q: string): void {
    this.query.set(q);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.loadPeople(), 250);
  }

  private loadPeople(): void {
    const q = this.query().trim();
    this.http.get<Person[]>('/api/users/admin/people', { params: q ? { q } : {} }).subscribe({
      next: (p) => this.people.set(p),
      error: () => this.fail('Impossible de charger la liste.'),
    });
  }

  private reload(): void {
    this.loadPeople();
    this.http.get<AccessRequest[]>('/api/access/requests').subscribe({
      next: (r) => this.requests.set(r),
      error: () => this.requests.set([]),
    });
    this.http.get<Application[]>('/api/users/admin/applications').subscribe({
      next: (a) => this.applications.set(a),
      error: () => this.applications.set([]),
    });
  }

  private ok(text: string): void {
    this.message.set({ kind: 'ok', text });
    this.reload();
  }
  private fail(text: string): void {
    this.message.set({ kind: 'error', text });
  }
  private run<T>(request: import('rxjs').Observable<T>, success: string, error: string, done?: (r: T) => void): void {
    this.busy.set(true);
    this.created.set(null);
    request.subscribe({
      next: (r) => { this.busy.set(false); done?.(r); this.ok(success); },
      error: (e) => { this.busy.set(false); this.fail(e?.error?.message ? String(e.error.message) : error); },
    });
  }

  protected toggle(key: string): void {
    this.open.set(this.open() === key ? null : key);
    this.accountEmail.set('');
    this.grantModule.set('');
  }

  private showCreated(email: string, r: Created): void {
    this.created.set({ email, password: r.provisionalPassword });
  }

  protected addVolunteer(): void {
    const email = this.newEmail.trim();
    if (!this.newFirst.trim() || !this.newLast.trim()) return this.fail('Prénom et nom obligatoires.');
    if (this.newAccount && !email) return this.fail('Un email est nécessaire pour créer le compte.');
    this.run(
      this.http.post<Created>('/api/users/admin/volunteers', {
        firstName: this.newFirst, lastName: this.newLast, email, phone: this.newPhone, createAccount: this.newAccount,
      }),
      'Bénévole ajouté.',
      'Ajout impossible.',
      (r) => { if (r.userId) this.showCreated(email, r); },
    );
    this.newFirst = this.newLast = this.newEmail = this.newPhone = '';
    this.adding.set(false);
  }

  protected createAccount(p: Person): void {
    const email = (this.accountEmail() || p.email || '').trim();
    if (!p.volunteerId || !email) return this.fail('Un email est nécessaire.');
    this.run(this.http.post<Created>(`/api/users/admin/volunteers/${p.volunteerId}/account`, { email }), 'Compte créé.', 'Création impossible.', (r) => this.showCreated(email, r));
  }

  protected setActive(p: Person, isActive: boolean): void {
    this.run(this.http.patch(`/api/users/${p.userId}`, { isActive }), isActive ? 'Compte réactivé.' : 'Compte désactivé.', 'Changement impossible.');
  }

  protected setRole(p: Person, role: RoleOpt, checked: boolean): void {
    const url = `/api/roles/users/${p.userId}/${role.id}`;
    this.run(checked ? this.http.post(url, {}) : this.http.delete(url), checked ? 'Rôle ajouté.' : 'Rôle retiré (appliqué à la prochaine connexion).', 'Changement de rôle impossible.');
  }

  protected grant(p: Person): void {
    this.run(
      this.http.post('/api/access/overrides', {
        userId: p.userId, module: this.grantModule(), level: this.grantLevel(), scope: 'ALL',
        reason: 'Accordé depuis la page Utilisateurs', expiresAt: null,
      }),
      'Droit accordé, sans date de fin.',
      'Action impossible.',
    );
  }

  protected approveApplication(a: Application): void {
    this.run(this.http.post<Created>(`/api/users/admin/applications/${a.id}/approve`, {}), 'Candidature validée.', 'Validation impossible.', (r) => this.showCreated(a.email, r));
  }
  protected rejectApplication(a: Application): void {
    this.run(this.http.post(`/api/users/admin/applications/${a.id}/reject`, {}), 'Candidature refusée.', 'Action impossible.');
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
