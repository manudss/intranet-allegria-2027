import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { TuiCheckbox, TuiNotification } from '@taiga-ui/core';
import { TuiTabs } from '@taiga-ui/kit';
import { switchMap, TimeoutError, timeout } from 'rxjs';

import { ConfirmDialogService } from '../../shared/confirm-dialog.service';
import { TuiChip } from '@taiga-ui/kit';
import { MODULE_LABELS } from '../../core/route-modules';
import { DataTableAction, DataTableActionEvent, DataTableColumn } from '../../shared/data-table';
import { SelectFieldComponent, SelectOption } from '../../shared/select-field.component';

/** Durée d'affichage du mot de passe provisoire, en secondes. */
const CREATED_VISIBLE_SECONDS = 120;
import { SHARED_IMPORTS } from '../../shared/shared-imports';

const VOLUNTEER_SAVE_TIMEOUT_MS = 40_000;
const VOLUNTEER_UNCONFIRMED = 'Enregistrement non confirmé. Vérifiez la liste des bénévoles avant de réessayer.';

type Person = {
  /** Identifiant de ligne du tableau (fiche bénévole, ou compte sans fiche en négatif). */
  id: number;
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
type Override = {
  id: number;
  userId: number;
  email: string;
  module: string;
  level: string;
  scope: string;
  reason: string | null;
  expiresAt: string | null;
};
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
 * Page Utilisateurs (ADMIN) : un tableau Taiga UI des bénévoles et comptes. Un clic sur une ligne ouvre
 * un volet pour cocher les rôles, accorder un droit en plus (sans date de fin), créer ou désactiver le
 * compte. Deux autres onglets : candidatures bénévoles et demandes d'accès. Aucun e-mail n'est envoyé.
 */
@Component({
  selector: 'app-utilisateurs',
  standalone: true,
  imports: [FormsModule, TuiChip, TuiTabs, TuiCheckbox, TuiNotification, SelectFieldComponent, ...SHARED_IMPORTS],
  styleUrls: ['../../shared/crud.scss'],
  styles: `
    .toolbar { display: flex; gap: 1rem; flex-wrap: wrap; align-items: center; }
    .toolbar tui-textfield { flex: 1 1 18rem; max-width: 28rem; }
    .section { display: grid; gap: 1rem; }
    .roles-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(12rem, 1fr)); gap: .5rem 1rem; }
    .group { display: grid; gap: .75rem; padding-block: .75rem; border-top: 1px solid var(--tui-border-normal, #ddd); }
    .group h3 { margin: 0; font-size: 1rem; }
    .row-actions { display: flex; flex-wrap: wrap; gap: .5rem; }
    .muted { color: var(--tui-text-secondary, #666); font-size: .875rem; margin: 0; }
    tui-drawer.volunteer-add .add-actions { display: grid; gap: .5rem; margin: 0; justify-content: stretch; }
    .add-actions::before { display: none; }
    .add-buttons { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: .5rem; }
    @media (max-width: 700px) {
      tui-drawer.volunteer-add {
        inset-inline: 0 auto;
        inset-block-end: auto;
        inline-size: 100vw;
        max-inline-size: 100vw;
        block-size: calc(100dvh - max(3rem, env(safe-area-inset-top)));
        box-sizing: border-box;
        padding: .5rem;
      }
    }
    .add-feedback { margin: 0; overflow-wrap: anywhere; }
    .add-feedback:not(.has-text) { position: absolute; }
    code { user-select: all; }
    @media (max-width: 767px) { .toolbar tui-textfield { max-width: none; } }
  `,
  template: `
    <app-page-layout
      title="Utilisateurs"
      description="Cherchez un bénévole pour lui donner des rôles ou un droit précis. Un rôle ajouté ou retiré s’applique à sa prochaine connexion. Les droits par rôle se règlent dans Paramètres et rôles."
    >
      <button actions tuiButton type="button" iconStart="@tui.plus" (click)="openAdd()">Ajouter un bénévole</button>

      @if (notice(); as n) {
        <div tuiNotification [appearance]="n.appearance" role="status">{{ n.text }}</div>
      }

      @if (created(); as c) {
        <div tuiNotification appearance="positive" role="status" class="created">
          <h3 class="tui-notification-title">Compte créé pour {{ c.email }}</h3>
          @if (c.password) {
            <p class="created-label">Mot de passe provisoire, à communiquer vous-même :</p>
            <div class="created-password">
              <code class="created-value">{{ c.password }}</code>
              <button tuiButton size="s" appearance="secondary" type="button" (click)="copyPassword(c.password)">
                {{ copied() ? 'Copié' : 'Copier' }}
              </button>
              <button tuiButton size="s" appearance="flat" type="button" (click)="hideCreated()">Masquer</button>
            </div>
            <p class="created-hint">
              Affiché une seule fois. Ce message disparaît dans {{ secondsLeft() }} s.
            </p>
          } @else {
            <p>Cet e-mail avait déjà un compte : il a été lié, son mot de passe n’a pas changé.</p>
          }
          <p class="created-hint">Rôle donné : Animateur.</p>
        </div>
      }

      <tui-tabs [activeItemIndex]="tabIndex()" (activeItemIndexChange)="tabIndex.set($event)">
        <button tuiTab type="button">Utilisateurs</button>
        <button tuiTab type="button">Droits en plus @if (overrides().length) { ({{ overrides().length }}) }</button>
        <button tuiTab type="button">Candidatures bénévoles @if (applications().length) { ({{ applications().length }}) }</button>
        <button tuiTab type="button">Demandes d’accès @if (requests().length) { ({{ requests().length }}) }</button>
      </tui-tabs>

      @switch (tabIndex()) {
        @case (0) {
          <section class="section" aria-label="Utilisateurs">
            <div class="toolbar">
              <tui-textfield iconStart="@tui.search">
                <label for="rechercher-un-utilisateur" tuiLabel>Rechercher un bénévole ou un compte</label>
                <input tuiInput id="rechercher-un-utilisateur" placeholder="Nom ou e-mail…" [value]="query()" (input)="search($any($event.target).value)" />
              </tui-textfield>
              <span class="muted">{{ people().length }} résultat(s){{ query().trim() ? '' : ' (les 50 premiers, utilisez la recherche)' }}</span>
            </div>
            @if (loading()) {
              <app-loading-skeleton />
            } @else {
              <app-data-table [rows]="people()" [columns]="userColumns" (rowSelected)="openPerson($event)" />
            }
          </section>
        }
        @case (1) {
          <section class="section" aria-label="Droits en plus">
            <p class="muted">Exceptions individuelles, accordées en plus des rôles. Cliquez sur une ligne pour changer le niveau ou la retirer.</p>
            <app-data-table [rows]="overrides()" [columns]="overrideColumns" [lineActions]="overrideActions" (rowSelected)="openOverride($event)" (actionSelected)="overrideAction($event)" />
            @if (!overrides().length) { <p class="muted">Aucune exception en cours.</p> }
          </section>
        }
        @case (2) {
          <section class="section" aria-label="Candidatures bénévoles">
            <app-data-table [rows]="applications()" [columns]="applicationColumns" [lineActions]="applicationActions" (rowSelected)="openApplication($event)" (actionSelected)="applicationAction($event)" />
            @if (!applications().length) { <p class="muted">Aucune candidature en attente.</p> }
          </section>
        }
        @default {
          <section class="section" aria-label="Demandes d’accès">
            <app-data-table [rows]="requests()" [columns]="requestColumns" (rowSelected)="openRequest($event)" />
            @if (!requests().length) { <p class="muted">Aucune demande en attente.</p> }
            <p class="muted">Aucun e-mail n’est envoyé : la personne voit son accès à sa prochaine visite.</p>
          </section>
        }
      }
    </app-page-layout>

    @if (drawer() === 'person' && person(); as p) {
      <tui-drawer direction="end">
        <header><h2>{{ p.name || p.email }}</h2></header>
        <p class="muted">{{ p.email || 'Pas d’e-mail' }} · {{ accountLabel(p) }}</p>
        @if (!p.hasAccount && p.volunteerId) {
          <div class="group">
            <h3>Créer le compte</h3>
            <tui-textfield iconStart="@tui.mail">
              <label for="email-compte" tuiLabel>E-mail du compte</label>
              <input tuiInput id="email-compte" type="email" [ngModel]="accountEmail() || p.email || ''" (ngModelChange)="accountEmail.set($event)" />
            </tui-textfield>
            <p class="muted">Rôle Animateur par défaut. Le mot de passe provisoire s’affiche une fois, aucun e-mail n’est envoyé.</p>
            <button tuiButton type="button" [disabled]="busy()" (click)="createAccount(p)">Créer le compte</button>
          </div>
        } @else if (p.userId) {
          <div class="group">
            <h3>Rôles</h3>
            <div class="roles-grid">
              @for (r of roles(); track r.id) {
                <label class="check">
                  <input type="checkbox" tuiCheckbox size="s" [checked]="p.roles.includes(r.code)" [disabled]="busy()" (change)="setRole(p, r, $any($event.target).checked)" />
                  {{ r.label }}
                </label>
              }
            </div>
          </div>
          <div class="group">
            <h3>Droits en plus (exceptions)</h3>
            @for (o of overridesFor(p); track o.id) {
              <div class="row-actions">
                <span tuiChip size="s">{{ moduleLabel(o.module) }} · {{ levelLabel(o.level) }}</span>
                <button tuiButton size="s" appearance="flat" type="button" (click)="openOverride(o)">Modifier</button>
                <button tuiButton size="s" appearance="secondary-destructive" type="button" [disabled]="busy()" (click)="removeOverride(o)">Retirer</button>
              </div>
            } @empty {
              <p class="muted">Aucune exception pour cette personne.</p>
            }
            <h3>Ajouter un droit en plus (sans date de fin)</h3>
            <app-select-field label="Module" icon="@tui.layout-grid" [options]="moduleOptions" [value]="grantModule()" (valueChange)="grantModule.set($event ?? '')" />
            <app-select-field label="Niveau" icon="@tui.shield" [options]="levelOptions" [value]="grantLevel()" (valueChange)="grantLevel.set($event ?? 'VIEW')" />
            <button tuiButton type="button" appearance="secondary" [disabled]="busy() || !grantModule()" (click)="grant(p)">Accorder ce droit</button>
          </div>
          <div class="group">
            <h3>Compte</h3>
            @if (canSendLink()) {
              <button tuiButton size="s" appearance="secondary" type="button" [disabled]="busy()" (click)="sendAccessLink(p)">
                Envoyer un lien d’accès par e-mail
              </button>
              <p class="muted">Un seul courriel : le bénévole clique, entre, et son adresse est validée du même geste.</p>
            }
            <button tuiButton type="button" [appearance]="p.isActive ? 'secondary-destructive' : 'secondary'" [disabled]="busy()" (click)="setActive(p, !p.isActive)">
              {{ p.isActive ? 'Désactiver le compte' : 'Réactiver le compte' }}
            </button>
          </div>
        }
        <footer><button tuiButton appearance="flat" type="button" (click)="closeDrawer()">Fermer</button></footer>
      </tui-drawer>
    }

    @if (drawer() === 'override' && override(); as o) {
      <tui-drawer direction="end">
        <header><h2>{{ moduleLabel(o.module) }}</h2></header>
        <p class="muted">{{ o.email }} · {{ o.expiresAt ? 'jusqu’au ' + (o.expiresAt | date: 'dd/MM/yyyy') : 'sans date de fin' }}</p>
        @if (o.reason) { <p><strong>Motif :</strong> {{ o.reason }}</p> }
        <div class="group">
          <h3>Niveau</h3>
          <app-select-field label="Niveau" icon="@tui.shield" [options]="levelOptions" [value]="editLevel() || o.level" (valueChange)="editLevel.set($event ?? '')" />
        </div>
        <footer>
          <button tuiButton appearance="flat" type="button" (click)="closeDrawer()">Fermer</button>
          <button tuiButton appearance="secondary-destructive" type="button" [disabled]="busy()" (click)="removeOverride(o)">Retirer</button>
          <button tuiButton type="button" [disabled]="busy() || !editLevel() || editLevel() === o.level" (click)="changeLevel(o)">Enregistrer le niveau</button>
        </footer>
      </tui-drawer>
    }

    @if (drawer() === 'add') {
      <tui-drawer class="volunteer-add" direction="end">
        <header><h2>Ajouter un bénévole</h2></header>
        <form id="volunteer-add-form" class="drawer-form" (ngSubmit)="addVolunteer()">
          <tui-textfield iconStart="@tui.user">
            <label for="nv-prenom" tuiLabel>Prénom</label>
            <input tuiInput id="nv-prenom" name="fn" required [(ngModel)]="newFirst" />
          </tui-textfield>
          <tui-textfield iconStart="@tui.user">
            <label for="nv-nom" tuiLabel>Nom</label>
            <input tuiInput id="nv-nom" name="ln" required [(ngModel)]="newLast" />
          </tui-textfield>
          <tui-textfield iconStart="@tui.mail">
            <label for="nv-email" tuiLabel>E-mail</label>
            <input tuiInput id="nv-email" name="em" type="email" [(ngModel)]="newEmail" />
          </tui-textfield>
          <tui-textfield iconStart="@tui.phone">
            <label for="nv-tel" tuiLabel>Téléphone</label>
            <input tuiInput id="nv-tel" name="ph" [(ngModel)]="newPhone" />
          </tui-textfield>
          <label class="check"><input type="checkbox" tuiCheckbox size="s" name="acc" [(ngModel)]="newAccount" /> Créer aussi son compte (rôle Animateur, e-mail nécessaire)</label>
          <p class="muted">Aucun e-mail n’est envoyé : le mot de passe provisoire s’affiche une fois.</p>
        </form>
        <footer class="add-actions">
          <div role="status" class="add-feedback muted" [class.has-text]="addPending()">
            @if (addPending()) { Enregistrement en cours… }
          </div>
          <div role="alert" class="add-feedback" [class.has-text]="!!addError()">{{ addError() }}</div>
          <div class="add-buttons">
            <button tuiButton appearance="flat" type="button" [disabled]="addPending()" (click)="closeDrawer()">Annuler</button>
            <button tuiButton form="volunteer-add-form" type="submit" [disabled]="busy()">{{ addPending() ? 'Ajout en cours…' : 'Ajouter' }}</button>
          </div>
        </footer>
      </tui-drawer>
    }

    @if (drawer() === 'application' && application(); as a) {
      <tui-drawer direction="end">
        <header><h2>{{ a.firstName }} {{ a.lastName }}</h2></header>
        <p class="muted">{{ a.email }} · {{ a.phone }}</p>
        @if (a.missionsOfInterest?.length) { <p><strong>Missions :</strong> {{ a.missionsOfInterest!.join(', ') }}</p> }
        @if (a.availability) { <p><strong>Disponibilités :</strong> {{ a.availability }}</p> }
        @if (a.motivation) { <p><strong>Motivation :</strong> {{ a.motivation }}</p> }
        <footer>
          <button tuiButton appearance="flat" type="button" (click)="closeDrawer()">Fermer</button>
          <button tuiButton appearance="secondary-destructive" type="button" [disabled]="busy()" (click)="rejectApplication(a)">Refuser</button>
          <button tuiButton type="button" [disabled]="busy()" (click)="approveApplication(a)">Valider (fiche, compte, rôle Animateur)</button>
        </footer>
      </tui-drawer>
    }

    @if (drawer() === 'request' && request(); as r) {
      <tui-drawer direction="end">
        <header><h2>{{ r.name || r.email }}</h2></header>
        <p class="muted">{{ r.email }}@if (r.pagePath) { · page {{ r.pagePath }} }</p>
        <p><strong>Demande :</strong> {{ moduleLabel(r.module) }}</p>
        @if (r.reason) { <p><strong>Motif :</strong> {{ r.reason }}</p> }
        <div class="group">
          <h3>Décision</h3>
          <div class="row-actions">
            <button tuiButton type="button" [disabled]="busy()" (click)="approveOverride(r)">Accorder ce droit seul (sans date de fin)</button>
            @for (role of r.suggestedRoles; track role.code) {
              <button tuiButton type="button" appearance="secondary" [disabled]="busy()" (click)="approveRole(r, role.code)">Ajouter le rôle {{ role.label }}</button>
            }
            <button tuiButton type="button" appearance="secondary-destructive" [disabled]="busy()" (click)="refuse(r)">Refuser</button>
          </div>
        </div>
        <footer><button tuiButton appearance="flat" type="button" (click)="closeDrawer()">Fermer</button></footer>
      </tui-drawer>
    }
  `,
})
export class UtilisateursPage implements OnInit, OnDestroy {
  ngOnDestroy(): void {
    this.stopHideCountdown();
  }

  private readonly http = inject(HttpClient);
  protected readonly notice = signal<{ text: string; appearance: 'positive' | 'negative' } | null>(null);
  private readonly confirm = inject(ConfirmDialogService);

  protected readonly tabIndex = signal(0);
  protected readonly people = signal<Person[]>([]);
  protected readonly roles = signal<RoleOpt[]>([]);
  protected readonly requests = signal<AccessRequest[]>([]);
  protected readonly applications = signal<Application[]>([]);
  protected readonly query = signal('');
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly addError = signal('');
  protected readonly addPending = signal(false);
  protected readonly drawer = signal<'person' | 'add' | 'application' | 'request' | 'override' | null>(null);
  protected readonly overrides = signal<Override[]>([]);
  protected readonly editLevel = signal('');
  protected readonly selectedKey = signal<number | null>(null);
  protected readonly person = computed(() => this.people().find((p) => p.id === this.selectedKey()) ?? null);
  protected readonly application = computed(() => this.applications().find((a) => a.id === this.selectedKey()) ?? null);
  protected readonly override = computed(() => this.overrides().find((o) => o.id === this.selectedKey()) ?? null);
  protected readonly request = computed(() => this.requests().find((r) => r.id === this.selectedKey()) ?? null);
  protected readonly created = signal<{ email: string; password: string | null } | null>(null);
  protected readonly authMethods = signal<{ magicLink: boolean; passwordReset: boolean } | null>(null);
  /** Mot de passe provisoire : copie et disparition automatique, il ne reste pas à l'écran. */
  protected readonly copied = signal(false);
  protected readonly secondsLeft = signal(CREATED_VISIBLE_SECONDS);
  private hideTimer: ReturnType<typeof setInterval> | null = null;
  protected readonly accountEmail = signal('');
  protected readonly grantModule = signal('');
  protected readonly grantLevel = signal('VIEW');
  protected readonly moduleOptions: SelectOption<string>[] = Object.entries(MODULE_LABELS).map(([value, label]) => ({ value, label }));
  protected readonly levelOptions: SelectOption<string>[] = [
    { value: 'VIEW', label: 'Voir' },
    { value: 'EDIT', label: 'Modifier' },
    { value: 'MANAGE', label: 'Gérer' },
  ];
  protected newFirst = '';
  protected newLast = '';
  protected newEmail = '';
  protected newPhone = '';
  protected newAccount = true;
  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  protected readonly userColumns: readonly DataTableColumn<Person>[] = [
    {
      key: 'name', label: 'Nom', type: 'text', size: 'large',
      value: (p) => p.name || p.email || '—',
      presentation: { type: 'person', subtitle: (p) => p.email || 'Pas d’e-mail' },
    },
    {
      key: 'account', label: 'Compte', type: 'list', size: 'small',
      value: (p) => this.accountLabel(p),
      presentation: {
        type: 'badge',
        appearance: (p) => (!p.hasAccount ? 'neutral' : p.isActive ? 'positive' : 'negative'),
        icon: (p) => (!p.hasAccount ? '@tui.user-x' : p.isActive ? '@tui.user-check' : '@tui.ban'),
      },
    },
    {
      key: 'roles', label: 'Rôles', type: 'text', size: 'xlarge',
      value: (p) => (p.roles.length ? p.roles.join(', ') : 'Aucun rôle'),
      presentation: { type: 'chips', autoColor: true, values: (p) => p.roles },
    },
    {
      key: 'overrides', label: 'Droits en plus', type: 'text', size: 'xlarge',
      value: (p) => this.overridesFor(p).map((o) => this.overrideLabel(o)).join(', ') || 'Aucun',
      presentation: { type: 'chips', values: (p) => this.overridesFor(p).map((o) => this.overrideLabel(o)) },
    },
  ];
  protected readonly overrideColumns: readonly DataTableColumn<Override>[] = [
    { key: 'email', label: 'Personne', type: 'text', size: 'large', value: (o) => o.email, presentation: { type: 'person' } },
    { key: 'module', label: 'Module', type: 'list', size: 'medium', value: (o) => this.moduleLabel(o.module), presentation: { type: 'chip', autoColor: true, icon: () => '@tui.key-round' } },
    { key: 'level', label: 'Niveau', type: 'list', size: 'small', value: (o) => this.levelLabel(o.level), presentation: { type: 'badge', appearance: (o) => (o.level === 'MANAGE' ? 'warning' : o.level === 'EDIT' ? 'info' : 'neutral') } },
    { key: 'expires', label: 'Fin', type: 'text', size: 'small', value: (o) => (o.expiresAt ? o.expiresAt.slice(0, 10) : 'Sans date de fin') },
    { key: 'reason', label: 'Motif', type: 'text', size: 'xlarge', value: (o) => o.reason || '—' },
  ];
  protected readonly overrideActions: readonly DataTableAction<Override>[] = [
    { id: 'remove', label: 'Retirer', icon: '@tui.trash', appearance: 'secondary-destructive' },
  ];
  protected readonly applicationColumns: readonly DataTableColumn<Application>[] = [
    {
      key: 'name', label: 'Candidat', type: 'text', size: 'large',
      value: (a) => `${a.firstName} ${a.lastName}`,
      presentation: { type: 'person', subtitle: (a) => a.email },
    },
    { key: 'phone', label: 'Téléphone', type: 'text', size: 'medium', value: (a) => a.phone || '—', presentation: { type: 'icon', icon: () => '@tui.phone' } },
    {
      key: 'missions', label: 'Missions', type: 'text', size: 'xlarge',
      value: (a) => (a.missionsOfInterest ?? []).join(', ') || '—',
      presentation: { type: 'chips', autoColor: true, values: (a) => a.missionsOfInterest ?? [] },
    },
    { key: 'availability', label: 'Disponibilités', type: 'text', size: 'large', value: (a) => a.availability || '—', hidden: true },
  ];
  protected readonly applicationActions: readonly DataTableAction<Application>[] = [
    { id: 'approve', label: 'Valider', icon: '@tui.check' },
    { id: 'reject', label: 'Refuser', icon: '@tui.x', appearance: 'secondary-destructive' },
  ];
  protected readonly requestColumns: readonly DataTableColumn<AccessRequest>[] = [
    {
      key: 'name', label: 'Demandeur', type: 'text', size: 'large',
      value: (r) => r.name || r.email,
      presentation: { type: 'person', subtitle: (r) => r.email },
    },
    {
      key: 'module', label: 'Accès demandé', type: 'list', size: 'medium',
      value: (r) => this.moduleLabel(r.module),
      presentation: { type: 'chip', autoColor: true, icon: () => '@tui.key-round' },
    },
    { key: 'reason', label: 'Motif', type: 'text', size: 'xlarge', value: (r) => r.reason || '—' },
  ];

  ngOnInit(): void {
    this.reload();
    this.http.get<RoleOpt[]>('/api/roles').subscribe((r) => this.roles.set(r));
    // L'envoi d'un lien n'apparaît que si le serveur confirme que l'e-mail est configuré.
    this.http.get<{ magicLink: boolean; passwordReset: boolean }>('/api/auth/methods').subscribe({
      next: (m) => this.authMethods.set(m),
      error: () => this.authMethods.set(null),
    });
  }

  protected moduleLabel(code: string): string {
    return MODULE_LABELS[code] ?? code;
  }
  protected levelLabel(code: string): string {
    return this.levelOptions.find((l) => l.value === code)?.label ?? code;
  }
  protected overrideLabel(o: Override): string {
    return `${this.moduleLabel(o.module)} · ${this.levelLabel(o.level)}`;
  }
  protected overridesFor(p: Person): Override[] {
    return p.userId ? this.overrides().filter((o) => o.userId === p.userId) : [];
  }
  protected accountLabel(p: Person): string {
    return !p.hasAccount ? 'Pas de compte' : p.isActive ? 'Compte actif' : 'Compte désactivé';
  }

  protected search(q: string): void {
    this.query.set(q);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.loadPeople(), 250);
  }

  private loadPeople(): void {
    const q = this.query().trim();
    this.http.get<Omit<Person, 'id'>[]>('/api/users/admin/people', { params: q ? { q } : {} }).subscribe({
      next: (rows) => {
        this.people.set(rows.map((p) => ({ ...p, id: p.volunteerId ?? -(p.userId ?? 0) })));
        this.loading.set(false);
      },
      error: () => { this.loading.set(false); this.fail('Impossible de charger la liste.'); },
    });
  }

  private reload(): void {
    this.loadPeople();
    this.http.get<AccessRequest[]>('/api/access/requests').subscribe({
      next: (r) => this.requests.set(r),
      error: () => this.requests.set([]),
    });
    this.http.get<Override[]>('/api/access/overrides').subscribe({
      next: (o) => this.overrides.set(o),
      error: () => this.overrides.set([]),
    });
    this.http.get<Application[]>('/api/users/admin/applications').subscribe({
      next: (a) => this.applications.set(a),
      error: () => this.applications.set([]),
    });
  }

  private notify(text: string, appearance: 'positive' | 'negative'): void {
    this.notice.set({ text, appearance });
  }
  private ok(text: string, closeDrawer = false): void {
    this.notify(text, 'positive');
    if (closeDrawer) this.closeDrawer();
    this.reload();
  }
  private fail(text: string): void {
    this.notify(text, 'negative');
  }
  private run<T>(request: import('rxjs').Observable<T>, success: string, error: string, done?: (r: T) => void, closeDrawer = false): void {
    this.busy.set(true);
    this.created.set(null);
    request.subscribe({
      next: (r) => { this.busy.set(false); done?.(r); this.ok(success, closeDrawer); },
      error: (e) => {
        this.busy.set(false);
        const message = e?.error?.message ? String(e.error.message) : error;
        if (this.drawer() === 'add') this.addError.set(message);
        else this.fail(message);
      },
    });
  }

  protected openPerson(p: Person): void {
    this.selectedKey.set(p.id);
    this.accountEmail.set('');
    this.grantModule.set('');
    this.drawer.set('person');
  }
  protected openApplication(a: Application): void {
    this.selectedKey.set(a.id);
    this.drawer.set('application');
  }
  protected openRequest(r: AccessRequest): void {
    this.selectedKey.set(r.id);
    this.drawer.set('request');
  }
  protected openOverride(o: Override): void {
    this.selectedKey.set(o.id);
    this.editLevel.set('');
    this.drawer.set('override');
  }
  protected overrideAction(event: DataTableActionEvent<Override>): void {
    this.removeOverride(event.row);
  }
  protected removeOverride(o: Override): void {
    this.confirm
      .ask({ title: 'Retirer ce droit', message: `Retirer « ${this.overrideLabel(o)} » à ${o.email} ? La personne perd cet accès à sa prochaine connexion.`, yes: 'Retirer' })
      .subscribe((yes) => {
        if (yes) this.run(this.http.delete(`/api/access/overrides/${o.id}`), 'Droit retiré.', 'Action impossible.', undefined, this.drawer() === 'override');
      });
  }
  protected changeLevel(o: Override): void {
    const level = this.editLevel();
    this.run(
      this.http.delete(`/api/access/overrides/${o.id}`).pipe(
        switchMap(() => this.http.post('/api/access/overrides', { userId: o.userId, module: o.module, level, scope: o.scope, reason: o.reason || 'Niveau modifié depuis la page Utilisateurs', expiresAt: o.expiresAt })),
      ),
      'Niveau modifié.',
      'Action impossible.',
      undefined,
      true,
    );
  }
  protected openAdd(): void {
    this.addError.set('');
    this.drawer.set('add');
  }
  protected closeDrawer(): void {
    this.drawer.set(null);
    this.selectedKey.set(null);
  }
  protected applicationAction(event: DataTableActionEvent<Application>): void {
    if (event.action.id === 'approve') this.approveApplication(event.row);
    else this.rejectApplication(event.row);
  }

  /** Le mot de passe provisoire n'est affiché qu'un temps : il ne doit pas rester à l'écran. */
  /** Méthodes d'authentification ouvertes côté serveur : le bouton n'apparaît que si l'envoi existe. */
  protected readonly canSendLink = computed(() => this.authMethods()?.magicLink === true);

  protected sendAccessLink(p: Person): void {
    if (!p.userId) return;
    this.run(
      this.http.post(`/api/users/${p.userId}/send-access-link`, { surface: 'web' }),
      'Lien envoyé à l’adresse du compte.',
      'Envoi impossible.',
    );
  }

  private showCreated(email: string, r: Created): void {
    this.created.set({ email, password: r.provisionalPassword });
    this.copied.set(false);
    this.startHideCountdown();
  }

  private startHideCountdown(): void {
    this.stopHideCountdown();
    this.secondsLeft.set(CREATED_VISIBLE_SECONDS);
    this.hideTimer = setInterval(() => {
      const left = this.secondsLeft() - 1;
      if (left <= 0) {
        this.hideCreated();
        return;
      }
      this.secondsLeft.set(left);
    }, 1000);
  }

  private stopHideCountdown(): void {
    if (this.hideTimer) clearInterval(this.hideTimer);
    this.hideTimer = null;
  }

  protected hideCreated(): void {
    this.stopHideCountdown();
    this.created.set(null);
  }

  protected copyPassword(password: string): void {
    const clipboard = globalThis.navigator?.clipboard;
    if (!clipboard) return this.fail('Copie impossible : sélectionnez le mot de passe à la main.');
    clipboard.writeText(password).then(
      () => this.copied.set(true),
      () => this.fail('Copie impossible : sélectionnez le mot de passe à la main.'),
    );
  }

  protected addVolunteer(): void {
    if (this.busy()) return;
    this.addError.set('');
    const email = this.newEmail.trim();
    if (!this.newFirst.trim() || !this.newLast.trim()) return this.addError.set('Prénom et nom obligatoires.');
    if (this.newAccount && !email) return this.addError.set('Un e-mail est nécessaire pour créer le compte.');
    this.addPending.set(true);
    this.busy.set(true);
    this.created.set(null);
    this.http.post<Created>('/api/users/admin/volunteers', {
      firstName: this.newFirst, lastName: this.newLast, email, phone: this.newPhone, createAccount: this.newAccount,
    }).pipe(timeout({ first: VOLUNTEER_SAVE_TIMEOUT_MS })).subscribe({
      next: (r) => {
        this.addPending.set(false);
        this.busy.set(false);
        if (r.userId) this.showCreated(email, r);
        this.newFirst = this.newLast = this.newEmail = this.newPhone = '';
        this.ok('Bénévole ajouté.', true);
      },
      error: (e) => {
        this.addPending.set(false);
        this.busy.set(false);
        this.addError.set(e instanceof TimeoutError || e?.status === 0 || e?.status === 504
          ? VOLUNTEER_UNCONFIRMED
          : e?.error?.message ? String(e.error.message) : 'Ajout impossible.');
      },
    });
  }

  protected createAccount(p: Person): void {
    const email = (this.accountEmail() || p.email || '').trim();
    if (!p.volunteerId || !email) return this.fail('Un e-mail est nécessaire.');
    this.run(this.http.post<Created>(`/api/users/admin/volunteers/${p.volunteerId}/account`, { email }), 'Compte créé.', 'Création impossible.', (r) => this.showCreated(email, r), true);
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
    this.run(this.http.post<Created>(`/api/users/admin/applications/${a.id}/approve`, {}), 'Candidature validée.', 'Validation impossible.', (r) => this.showCreated(a.email, r), true);
  }
  protected rejectApplication(a: Application): void {
    this.run(this.http.post(`/api/users/admin/applications/${a.id}/reject`, {}), 'Candidature refusée.', 'Action impossible.', undefined, true);
  }

  protected approveOverride(r: AccessRequest): void {
    this.run(this.http.post(`/api/access/requests/${r.id}/approve-override`, {}), 'Droit accordé, sans date de fin.', 'Action impossible.', undefined, true);
  }
  protected approveRole(r: AccessRequest, roleCode: string): void {
    this.run(this.http.post(`/api/access/requests/${r.id}/approve-role`, { roleCode }), 'Rôle ajouté (appliqué à la prochaine connexion).', 'Action impossible.', undefined, true);
  }
  protected refuse(r: AccessRequest): void {
    this.run(this.http.post(`/api/access/requests/${r.id}/refuse`, {}), 'Demande refusée.', 'Action impossible.', undefined, true);
  }
}
