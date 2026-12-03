import { ActivatedRoute } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, ElementRef, HostListener, effect, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { firstValueFrom } from 'rxjs';
import { DIOCESES } from '@mej-allegria/shared';
import { SHARED_IMPORTS } from '../../shared/shared-imports';
import { AuthService } from '../../core/auth.service';
import { FamilyRegistrationsApiService } from '../../services/api.services';
import type { RegistrationStaffPage, RegistrationStaffRow } from '../../models/models';
import { FamilyRulesEditor } from './family-rules-editor';
import { RegistrationDossier } from './registration-dossier';
import {
  DECISIONS,
  EMPTY_FILTERS,
  KANBAN_COLUMNS,
  QUEUE_STATES,
  STATE_LABELS,
  VIEWS,
  VIEW_KEY,
  activeFilterCount,
  afterDecision,
  canDecide,
  decisionsFor,
  displayName,
  initials,
  neighbour,
  rowKey,
  shortcutDecision,
  stateLabel,
  stateTone,
  toQuery,
} from './registrations-logic';
import { SAVED_KEY, readSavedViews, withSavedView, withoutSavedView } from './registrations-logic';
import type { RegistrationFilters, RegistrationView, SavedView } from './registrations-logic';

interface Pending {
  rows: RegistrationStaffRow[];
  state: string;
}
interface Column {
  rows: RegistrationStaffRow[];
  total: number;
}
const readView = (): RegistrationView => {
  try {
    const v = localStorage.getItem(VIEW_KEY);
    return v === 'kanban' || v === 'queue' ? v : 'list';
  } catch {
    return 'list';
  }
};

@Component({
  selector: 'app-family-registrations',
  imports: [...SHARED_IMPORTS, DatePipe, FamilyRulesEditor, RegistrationDossier],
  template: `
    <app-page-layout
      title="Inscriptions des familles"
      description="Dossiers par jeune, suivi et corrections. Aucune donnée de santé dans cette vue."
    >
      <button actions tuiButton type="button" (click)="reload()">Actualiser</button>
      @if (error()) {
        <p role="alert">{{ error() }}</p>
      }
      @if (notice()) {
        <p role="status" class="notice">{{ notice() }}</p>
      }
      <div class="toolbar">
        <tui-textfield
          ><label tuiLabel for="family-search">Rechercher (nom, e-mail, diocèse, ville)</label
          ><input tuiInput id="family-search" [value]="filters().q" (input)="onSearch($any($event.target).value)"
        /></tui-textfield>
        <label class="field">Assigné
          <select [value]="filters().assignee" (change)="setFilter({ assignee: $any($event.target).value })">
            <option value="">Tous</option>
            <option value="me">Moi</option>
            <option value="none">Non assignés</option>
            @for (m of staff(); track m) {
              <option [value]="m">{{ name(m) }}</option>
            }
          </select>
        </label>
        <label class="field">Diocèse
          <select [value]="filters().diocese" (change)="setFilter({ diocese: $any($event.target).value })">
            <option value="">Tous</option>
            @for (d of dioceses; track d.id) {
              <option [value]="d.id">{{ d.name }}</option>
            }
          </select>
        </label>
        <label class="field">Branche
          <select [value]="filters().branch" (change)="setFilter({ branch: $any($event.target).value })">
            <option value="">Toutes</option>
            <option value="TA">TA</option>
            <option value="ES">ES</option>
          </select>
        </label>
        <label class="check"><input type="checkbox" [checked]="filters().incomplete" (change)="setFilter({ incomplete: $any($event.target).checked })" /> Attestations incomplètes</label>
        <label class="field">Tri
          <select [value]="filters().sort" (change)="setFilter({ sort: $any($event.target).value })">
            <option value="priority">À traiter d'abord</option>
            <option value="recent">Plus récents</option>
            <option value="name">Nom</option>
          </select>
        </label>
        <div class="saved">
          @for (v of savedViews(); track v.name) {
            <span class="chip"><button type="button" (click)="applySaved(v.name)">{{ v.name }}</button><button type="button" [attr.aria-label]="'Supprimer la vue ' + v.name" (click)="removeSaved(v.name)">×</button></span>
          }
          @if (naming()) {
            <label class="field">Nom de la vue
              <input #nm maxlength="40" (keydown.enter)="saveView(nm.value)" />
            </label>
            <button type="button" class="chip" (click)="saveView(nm.value)">Enregistrer</button>
            <button type="button" class="chip" (click)="naming.set(false)">Annuler</button>
          } @else {
            <button type="button" class="chip" [disabled]="!filterCount()" (click)="naming.set(true)">Enregistrer ces filtres</button>
          }
        </div>
        <div class="views" role="group" aria-label="Affichage">
          @for (v of views; track v.id) {
            <button type="button" [attr.aria-pressed]="view() === v.id" [class.on]="view() === v.id" (click)="setView(v.id)">
              <span aria-hidden="true">{{ v.icon }}</span> {{ v.label }}
            </button>
          }
        </div>
      </div>
      @if (participant()) {
        <p class="chips"><span class="chip on">Fiche participant n° {{ participant() }} <button type="button" aria-label="Retirer ce filtre" (click)="clearParticipant()">×</button></span></p>
      }
      @if (view() !== 'kanban') {
        <div class="chips" role="group" aria-label="Filtrer par statut">
          <button type="button" class="chip" [class.on]="!filters().state" (click)="setFilter({ state: '' })">Tous <i>{{ counts()['ALL'] ?? 0 }}</i></button>
          <button type="button" class="chip" [class.on]="filters().state === queueStates" (click)="setFilter({ state: queueStates })">À traiter <i>{{ (counts()['SUBMITTED'] ?? 0) + (counts()['CORRECTION'] ?? 0) }}</i></button>
          @for (s of stateKeys; track s) {
            <button type="button" class="chip" [class.on]="filters().state === s" (click)="setFilter({ state: s })">{{ labels[s] }} <i>{{ counts()[s] ?? 0 }}</i></button>
          }
          <span class="muted">{{ data()?.unassigned ?? 0 }} non assignés · {{ data()?.mine ?? 0 }} pour moi</span>
        </div>
      }
      @if (loading() && !data()) {
        <p class="muted">Chargement des dossiers…</p>
      }

      @switch (view()) {
        @case ('list') {
          @if (selection().size) {
            <div class="bulk" role="region" aria-label="Actions groupées">
              <strong>{{ selection().size }} sélectionné(s)</strong>
              <button tuiButton size="s" type="button" (click)="askBulk('VALIDATED')">Valider</button>
              <button tuiButton size="s" appearance="secondary" type="button" (click)="askBulk('CORRECTION')">Demander une correction</button>
              <button tuiButton size="s" appearance="secondary" type="button" (click)="bulkAssign(me())">M'assigner</button>
              <label class="field inline">Assigner à
                <select (change)="bulkAssign($any($event.target).value); $any($event.target).value = ''">
                  <option value="">Choisir…</option>
                  @for (m of staff(); track m) {
                    <option [value]="m">{{ name(m) }}</option>
                  }
                </select>
              </label>
              <button tuiButton size="s" appearance="flat" type="button" (click)="clearSelection()">Tout désélectionner</button>
            </div>
          }
          <div class="tablewrap">
            <table>
              <caption class="sr">Dossiers d'inscription</caption>
              <thead>
                <tr>
                  <th scope="col"><input type="checkbox" aria-label="Sélectionner les dossiers de la page" [checked]="allSelected()" (change)="toggleAll($any($event.target).checked)" /></th>
                  <th scope="col">Jeune / famille</th>
                  <th scope="col">Statut</th>
                  <th scope="col">Diocèse</th>
                  <th scope="col">Attestations</th>
                  <th scope="col">Envoyé le</th>
                  <th scope="col">Assigné</th>
                </tr>
              </thead>
              <tbody>
                @for (r of rows(); track key(r)) {
                  <tr [class.sel]="selectedKey() === key(r)">
                    <td><input type="checkbox" [attr.aria-label]="'Sélectionner ' + r.firstName + ' ' + r.lastName" [checked]="selection().has(key(r))" (change)="toggle(r, $any($event.target).checked)" /></td>
                    <td>
                      <button type="button" class="link" (click)="open(r)"><strong>{{ r.firstName }} {{ r.lastName }}</strong></button>
                      @if (r.openedBy) {
                        <span class="presence">● {{ name(r.openedBy) }}</span>
                      }
                      <div class="muted">{{ r.contactName }} · {{ r.email }}</div>
                    </td>
                    <td><span class="tone" [attr.data-tone]="tone(r.state)">{{ label(r.state) }}</span></td>
                    <td>{{ r.dioceseLabel }} <span class="muted">{{ r.mejAgeGroup }}</span></td>
                    <td [class.warn]="r.signed < r.required">{{ r.signed }}/{{ r.required }}</td>
                    <td>{{ r.submittedAt | date: 'dd/MM/yyyy' : 'Europe/Paris' }}</td>
                    <td>@if (r.assignee) { <span class="avatar" [title]="name(r.assignee)">{{ ini(r.assignee) }}</span> } @else { <span class="muted">Non assigné</span> }</td>
                  </tr>
                } @empty {
                  <tr><td colspan="7" class="muted">
                    {{ loading() ? 'Chargement…' : 'Aucun dossier ne correspond. Les familles peuvent aussi être encore en brouillon.' }}
                    @if (filterCount() && !loading()) { <button type="button" class="link" (click)="resetFilters()">Réinitialiser les filtres</button> }
                  </td></tr>
                }
              </tbody>
            </table>
          </div>
          <div class="pager">
            <span class="muted">{{ rangeText() }}</span>
            <label class="field inline">Par page
              <select [value]="pageSize()" (change)="setPageSize(+$any($event.target).value)">
                @for (n of [25, 50, 100]; track n) { <option [value]="n">{{ n }}</option> }
              </select>
            </label>
            <button tuiButton size="s" appearance="secondary" type="button" [disabled]="page() <= 1" (click)="goto(page() - 1)">‹ Précédent</button>
            <span>Page {{ page() }} / {{ data()?.pages ?? 1 }}</span>
            <button tuiButton size="s" appearance="secondary" type="button" [disabled]="page() >= (data()?.pages ?? 1)" (click)="goto(page() + 1)">Suivant ›</button>
            <button tuiButton size="s" appearance="secondary" type="button" (click)="exportCsv()">Exporter en CSV</button>
          </div>
        }

        @case ('kanban') {
          <p class="muted">Faites glisser une carte vers une colonne de décision, ou utilisez le bouton « Décider » de la carte. Chaque changement demande une confirmation et est journalisé.</p>
          <div class="board">
            @for (c of columns; track c.id) {
              <section class="col" [attr.aria-label]="c.label" (dragover)="$event.preventDefault()" (drop)="dropOn(c.id)">
                <h3>{{ c.label }} <span class="chip">{{ colTotal(c.id) }}</span></h3>
                @for (r of colRows(c.id); track key(r)) {
                  <article class="kcard" draggable="true" (dragstart)="dragging.set(r)" [class.sel]="selectedKey() === key(r)">
                    <button type="button" class="link" (click)="open(r)"><strong>{{ r.firstName }} {{ r.lastName }}</strong></button>
                    <div class="muted">{{ r.dioceseLabel }} · {{ r.mejAgeGroup }} · {{ r.signed }}/{{ r.required }} attestations</div>
                    @if (r.correction && r.state === 'CORRECTION') { <div class="muted">Retour : {{ r.correction }}</div> }
                    @if (r.openedBy) { <div class="presence">● {{ name(r.openedBy) }} ouvre ce dossier</div> }
                    <div class="kfoot">
                      @if (r.assignee) { <span class="avatar" [title]="name(r.assignee)">{{ ini(r.assignee) }}</span> } @else { <span class="muted">Non assigné</span> }
                      @if (decisionsOf(r).length) {
                        <span class="menu">
                          <button type="button" tuiButton size="xs" appearance="flat" [attr.aria-expanded]="menuFor() === key(r)" (click)="menuFor.set(menuFor() === key(r) ? null : key(r))">⋯ Décider</button>
                          @if (menuFor() === key(r)) {
                            <ul role="menu">
                              @for (d of decisionsOf(r); track d) {
                                <li><button type="button" role="menuitem" (click)="menuFor.set(null); askOne(r, d)">{{ decisionLabel(d) }}</button></li>
                              }
                            </ul>
                          }
                        </span>
                      }
                    </div>
                  </article>
                } @empty {
                  <p class="muted">Aucun dossier.</p>
                }
                @if (colTotal(c.id) > colRows(c.id).length) {
                  <button type="button" tuiButton size="s" appearance="secondary" (click)="moreInColumn(c.id)">Charger plus ({{ colTotal(c.id) - colRows(c.id).length }})</button>
                }
              </section>
            }
          </div>
        }

        @case ('queue') {
          <div class="queue">
            <nav aria-label="File de traitement" class="qlist">
              @for (r of rows(); track key(r)) {
                <button type="button" class="qitem" [class.sel]="selectedKey() === key(r)" [attr.aria-current]="selectedKey() === key(r) ? 'true' : null" (click)="open(r)">
                  <strong>{{ r.firstName }} {{ r.lastName }}</strong>
                  <span class="tone" [attr.data-tone]="tone(r.state)">{{ label(r.state) }}</span>
                  <span class="muted">{{ r.dioceseLabel }} · {{ r.signed }}/{{ r.required }}@if (r.openedBy) { · ● {{ name(r.openedBy) }} }</span>
                </button>
              } @empty {
                <p class="muted">{{ loading() ? 'Chargement…' : 'Plus aucun dossier à traiter avec ces filtres.' }}</p>
              }
              <p class="muted">{{ rangeText() }}</p>
              @if (page() < (data()?.pages ?? 1)) {
                <button type="button" tuiButton size="s" appearance="secondary" (click)="goto(page() + 1)">Page suivante</button>
              }
            </nav>
            <div class="qdetail">
              @if (selectedRow(); as r) {
                <app-registration-dossier #dossier [row]="r" [staff]="staff()" [me]="me()" [busy]="busy()" [shortcuts]="true" (decide)="askOne($event.row, $event.state, $event.reason)" (assign)="assign($event.row, $event.assignee)">
                  <div nav class="qnav">
                    <button type="button" tuiButton size="s" appearance="secondary" (click)="step(-1)">‹ Précédent</button>
                    <span class="muted">{{ position() }}</span>
                    <button type="button" tuiButton size="s" appearance="secondary" (click)="step(1)">Suivant ›</button>
                  </div>
                </app-registration-dossier>
              } @else {
                <p class="muted">Choisissez un dossier dans la file : V valide, C demande une correction, R refuse (avec confirmation).</p>
              }
            </div>
          </div>
        }
      }

      @if (view() !== 'queue' && selectedRow(); as r) {
        <div class="backdrop" data-testid="drawer-backdrop" (click)="close()" aria-hidden="true"></div>
        <aside class="drawer" role="dialog" aria-label="Fiche du dossier">
          <div class="drawerbar">
            <span class="muted">Fiche du dossier</span>
            <button type="button" class="xbtn" data-testid="drawer-close" aria-label="Fermer la fiche du dossier" (click)="close()">✕</button>
          </div>
          <app-registration-dossier #dossier [row]="r" [staff]="staff()" [me]="me()" [busy]="busy()" (decide)="askOne($event.row, $event.state, $event.reason)" (assign)="assign($event.row, $event.assignee)" />
        </aside>
      }

      @if (pending(); as p) {
        <div class="overlay" role="presentation">
          <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="confirm-title" tabindex="-1" #dlg>
            <h2 id="confirm-title">{{ decisionLabel(p.state) }}</h2>
            <p>
              @if (p.rows.length === 1) { {{ p.rows[0].firstName }} {{ p.rows[0].lastName }} : {{ label(p.rows[0].state) }} → {{ label(p.state) }}. }
              @else { {{ p.rows.length }} dossiers seront modifiés, un par un, avec une ligne de journal chacun. }
            </p>
            @if (needsReason(p.state)) {
              <label for="confirm-reason">Motif (obligatoire, sans information médicale)</label>
              <textarea id="confirm-reason" rows="3" maxlength="500" [value]="pendingReason()" (input)="pendingReason.set($any($event.target).value)"></textarea>
            }
            <div class="buttons">
              <button tuiButton type="button" [disabled]="busy() || (needsReason(p.state) && !pendingReason().trim())" (click)="confirm()">Confirmer</button>
              <button tuiButton type="button" appearance="secondary" (click)="cancelPending()">Annuler</button>
            </div>
          </div>
        </div>
      }

      @if (auth.hasRole('ADMIN')) {
        <details>
          <summary>Règles et modèles validés de l'événement</summary>
          <p>
            Configuration explicite avant ouverture. Les modèles doivent être validés par l'organisation. Les données de démonstration viennent uniquement des seeds. Le volet santé reste verrouillé tant que le circuit et les prérequis de déploiement ne sont pas validés.
          </p>
          <app-family-rules-editor />
        </details>
      }
    </app-page-layout>
  `,
  styleUrl: './family-registrations.scss',
})
export class FamilyRegistrationsPage implements OnInit {
  private route = inject(ActivatedRoute);
  private api = inject(FamilyRegistrationsApiService);
  protected auth = inject(AuthService);
  protected readonly views = VIEWS;
  protected readonly columns = KANBAN_COLUMNS;
  protected readonly queueStates = QUEUE_STATES;
  protected readonly labels = STATE_LABELS;
  protected readonly stateKeys = Object.keys(STATE_LABELS);
  protected readonly dioceses = DIOCESES;
  protected readonly view = signal<RegistrationView>(readView());
  protected readonly filters = signal<RegistrationFilters>({ ...EMPTY_FILTERS });
  protected readonly participant = signal('');
  protected readonly savedViews = signal<SavedView[]>(readSavedViews());
  protected readonly naming = signal(false);
  protected readonly page = signal(1);
  protected readonly pageSize = signal(25);
  protected readonly data = signal<RegistrationStaffPage | null>(null);
  protected readonly board = signal<Record<string, Column>>({});
  private readonly colSize = signal<Record<string, number>>({});
  protected readonly loading = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly staff = signal<string[]>([]);
  protected readonly selection = signal<Set<string>>(new Set());
  protected readonly selectedRow = signal<RegistrationStaffRow | null>(null);
  protected readonly dragging = signal<RegistrationStaffRow | null>(null);
  protected readonly menuFor = signal<string | null>(null);
  protected readonly pending = signal<Pending | null>(null);
  protected readonly pendingReason = signal('');
  private readonly dossier = viewChild<RegistrationDossier>('dossier');
  private readonly dlg = viewChild<ElementRef<HTMLElement>>('dlg');
  private readonly focusDialog = effect(() => this.dlg()?.nativeElement.focus());
  private seq = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  protected readonly me = computed(() => this.auth.currentUser()?.email ?? '');
  protected readonly rows = computed(() => this.data()?.rows ?? []);
  protected readonly counts = computed(() => this.data()?.counts ?? {});
  protected readonly selectedKey = computed(() => {
    const r = this.selectedRow();
    return r ? rowKey(r) : null;
  });
  protected readonly filterCount = computed(() => activeFilterCount(this.filters()));
  protected readonly allSelected = computed(() => this.rows().length > 0 && this.rows().every((r) => this.selection().has(rowKey(r))));
  protected readonly position = computed(() => {
    const i = this.rows().findIndex((r) => rowKey(r) === this.selectedKey());
    return i < 0 ? '' : `${(this.page() - 1) * this.pageSize() + i + 1} / ${this.data()?.total ?? 0}`;
  });
  protected readonly rangeText = computed(() => {
    const d = this.data();
    if (!d || !d.total) return '0 dossier';
    const from = (d.page - 1) * d.pageSize + 1;
    return `${from}–${Math.min(d.page * d.pageSize, d.total)} sur ${d.total}`;
  });

  protected key = rowKey;
  protected name = displayName;
  protected ini = initials;
  protected label = stateLabel;
  protected tone = stateTone;
  protected decisionsOf = decisionsFor;
  protected needsReason = (s: string) => DECISIONS[s]?.needsReason ?? false;
  protected decisionLabel = (s: string) => DECISIONS[s]?.label ?? s;

  ngOnInit() {
    const p = this.route.snapshot.queryParamMap.get('participant');
    if (p) this.participant.set(p);
    if (this.view() === 'queue') this.filters.update((f) => ({ ...f, state: QUEUE_STATES }));
    void firstValueFrom(this.api.staffMembers()).then((m) => this.staff.set(m)).catch(() => undefined);
    void this.load(true);
  }

  protected reload() {
    void this.load();
  }
  protected setView(v: RegistrationView) {
    if (v === this.view()) return;
    this.view.set(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* stockage indisponible : la vue reste valable pour cette session */
    }
    // La file travaille sur « à traiter » ; revenir à la liste garde les autres filtres.
    this.filters.update((f) => ({ ...f, state: v === 'queue' ? f.state || QUEUE_STATES : v === 'kanban' ? '' : f.state }));
    this.page.set(1);
    this.selection.set(new Set());
    void this.load(v === 'queue');
  }
  protected setFilter(patch: Partial<RegistrationFilters>) {
    this.filters.update((f) => ({ ...f, ...patch }));
    this.page.set(1);
    this.selection.set(new Set());
    void this.load();
  }
  protected onSearch(q: string) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.setFilter({ q }), 300);
  }
  protected resetFilters() {
    this.participant.set('');
    this.setFilter({ ...EMPTY_FILTERS, state: this.view() === 'queue' ? QUEUE_STATES : '' });
  }
  protected applySaved(name: string) {
    const v = this.savedViews().find((x) => x.name === name);
    if (v) this.setFilter({ ...v.filters, state: this.view() === 'kanban' ? '' : v.filters.state });
  }
  protected saveView(name: string) {
    if (!name.trim()) return;
    this.persistSaved(withSavedView(this.savedViews(), name, this.filters()));
    this.naming.set(false);
    this.say('Vue enregistrée sur cet appareil.');
  }
  protected removeSaved(name: string) {
    this.persistSaved(withoutSavedView(this.savedViews(), name));
  }
  private persistSaved(list: SavedView[]) {
    this.savedViews.set(list);
    try {
      localStorage.setItem(SAVED_KEY, JSON.stringify(list));
    } catch {
      /* stockage indisponible : la vue reste valable jusqu'à la fermeture de la page */
    }
  }
  protected clearParticipant() {
    this.participant.set('');
    void this.load();
  }
  protected goto(p: number) {
    this.page.set(p);
    void this.load();
  }
  protected setPageSize(n: number) {
    this.pageSize.set(n);
    this.page.set(1);
    void this.load();
  }

  private query(extra = {}) {
    return toQuery(this.filters(), { participant: this.participant() || undefined, ...extra });
  }
  /** Charge la vue courante. Une réponse arrivée trop tard (filtre changé entre-temps) est ignorée. */
  protected async load(selectFirst = false) {
    const mine = ++this.seq;
    this.loading.set(true);
    try {
      if (this.view() === 'kanban') {
        const sizes = this.colSize();
        const results = await Promise.all(
          this.columns.map((c) => firstValueFrom(this.api.page(this.query({ state: c.states, page: 1, pageSize: sizes[c.id] ?? 10 })))),
        );
        if (mine !== this.seq) return;
        const board: Record<string, Column> = {};
        this.columns.forEach((c, i) => (board[c.id] = { rows: results[i].rows, total: results[i].total }));
        this.board.set(board);
        this.data.set(results[0]);
      } else {
        const d = await firstValueFrom(this.api.page(this.query({ page: this.page(), pageSize: this.pageSize() })));
        if (mine !== this.seq) return;
        this.data.set(d);
        if (d.page !== this.page()) this.page.set(d.page);
      }
      this.syncSelected(selectFirst || (!!this.participant() && !this.selectedRow()));
      this.error.set('');
    } catch {
      if (mine === this.seq) this.error.set('Chargement impossible. Aucun dossier affiché ne doit être considéré à jour.');
    } finally {
      if (mine === this.seq) this.loading.set(false);
    }
  }
  private allRows() {
    return this.view() === 'kanban' ? Object.values(this.board()).flatMap((c) => c.rows) : this.rows();
  }
  /** Garde la fiche ouverte à jour (même dossier, nouvelles données) ; la file ouvre le premier dossier. */
  private syncSelected(selectFirst: boolean) {
    const all = this.allRows();
    const cur = this.selectedKey();
    const fresh = cur ? all.find((r) => rowKey(r) === cur) : undefined;
    if (fresh) this.selectedRow.set(fresh);
    else if (selectFirst || (this.view() === 'queue' && !cur)) this.selectedRow.set(all[0] ?? null);
  }

  protected open(r: RegistrationStaffRow) {
    this.selectedRow.set(r);
  }
  protected close() {
    this.selectedRow.set(null);
  }
  protected step(dir: 1 | -1) {
    const n = neighbour(this.rows(), this.selectedKey(), dir);
    if (n) this.selectedRow.set(n);
  }
  protected toggle(r: RegistrationStaffRow, on: boolean) {
    const s = new Set(this.selection());
    if (on) s.add(rowKey(r));
    else s.delete(rowKey(r));
    this.selection.set(s);
  }
  protected clearSelection() {
    this.selection.set(new Set());
  }
  protected toggleAll(on: boolean) {
    this.selection.set(on ? new Set(this.rows().map(rowKey)) : new Set());
  }
  private selectedRows() {
    return this.rows().filter((r) => this.selection().has(rowKey(r)));
  }

  protected colRows = (id: string) => this.board()[id]?.rows ?? [];
  protected colTotal = (id: string) => this.board()[id]?.total ?? 0;
  protected moreInColumn(id: string) {
    this.colSize.update((s) => ({ ...s, [id]: Math.min((s[id] ?? 10) + 10, 100) }));
    void this.load();
  }
  protected dropOn(column: string) {
    const r = this.dragging();
    this.dragging.set(null);
    if (!r) return;
    const target = column;
    if (!decisionsFor(r).includes(target)) {
      this.say(canDecide(r) ? 'Ce changement de statut n\u2019est pas possible depuis ici.' : 'Un brouillon appartient encore \u00e0 la famille.');
      return;
    }
    this.askOne(r, target);
  }

  protected askOne(row: RegistrationStaffRow, state: string, reason = '') {
    this.pendingReason.set(reason);
    this.pending.set({ rows: [row], state });
  }
  protected askBulk(state: string) {
    const rows = this.selectedRows().filter(canDecide);
    if (!rows.length) return this.say('Aucun dossier envoy\u00e9 dans la s\u00e9lection.');
    this.pendingReason.set('');
    this.pending.set({ rows, state });
  }
  protected cancelPending() {
    this.pending.set(null);
  }
  protected async confirm() {
    const p = this.pending();
    if (!p || this.busy()) return;
    this.busy.set(true);
    const reason = this.pendingReason().trim();
    const decided = p.rows.length === 1 ? rowKey(p.rows[0]) : null;
    const nextRow = decided && this.view() === 'queue' ? afterDecision(this.rows(), decided) : null;
    try {
      if (p.rows.length === 1) {
        const r = p.rows[0];
        await firstValueFrom(this.api.review(r.familyId, r.youthId, r.revision, p.state, reason));
        this.say('Décision enregistrée et journalisée.');
      } else {
        const res = await firstValueFrom(this.api.bulkReview(p.rows.map((r) => ({ family: r.familyId, youth: r.youthId })), p.state, reason));
        this.say(res.failed.length ? `${res.done} dossier(s) modifié(s), ${res.failed.length} refusé(s) : ${res.failed[0].message}` : `${res.done} dossier(s) modifié(s).`);
        this.selection.set(new Set());
      }
      this.pending.set(null);
      if (nextRow) this.selectedRow.set(nextRow);
      await this.load();
      await this.dossier()?.refresh();
    } catch (e) {
      this.pending.set(null);
      this.error.set(
        e instanceof HttpErrorResponse && e.status === 409
          ? 'Une autre personne a modifié ce dossier. La liste est rechargée : vérifiez avant de décider à nouveau.'
          : 'Décision non enregistrée. Actualisez et vérifiez le motif.',
      );
      await this.load();
    } finally {
      this.busy.set(false);
    }
  }

  protected async assign(row: RegistrationStaffRow, assignee: string | null) {
    await this.doAssign([{ family: row.familyId, youth: row.youthId }], assignee);
  }
  protected async bulkAssign(assignee: string) {
    if (!assignee) return;
    await this.doAssign(this.selectedRows().map((r) => ({ family: r.familyId, youth: r.youthId })), assignee);
    this.selection.set(new Set());
  }
  private async doAssign(items: { family: string; youth: string }[], assignee: string | null) {
    if (!items.length) return;
    try {
      await firstValueFrom(this.api.assignMany(items, assignee));
      this.say(assignee ? `Assigné à ${displayName(assignee)}.` : 'Dossier libéré.');
      await this.load();
      await this.dossier()?.refresh();
    } catch {
      this.error.set('Assignation non enregistrée.');
    }
  }
  protected async exportCsv() {
    try {
      const blob = await firstValueFrom(this.api.exportCsv(this.query()));
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'inscriptions-familles.csv';
      a.click();
      URL.revokeObjectURL(url);
      this.say('Export généré : chaque dossier exporté est journalisé.');
    } catch {
      this.error.set('Export impossible (5000 dossiers maximum : affinez les filtres).');
    }
  }
  private say(text: string) {
    this.notice.set(text);
    setTimeout(() => this.notice() === text && this.notice.set(''), 6000);
  }

  /** Raccourcis de la file : ils ouvrent la confirmation, ils ne décident jamais seuls. */
  @HostListener('document:keydown', ['$event'])
  protected onKey(ev: KeyboardEvent) {
    if (ev.key === 'Escape') {
      if (this.pending()) this.cancelPending();
      else if (this.view() !== 'queue' && this.selectedRow()) this.close();
      return;
    }
    if (this.view() !== 'queue' || this.pending()) return;
    const r = this.selectedRow();
    const d = shortcutDecision(ev);
    if (!r || !d || !decisionsFor(r).includes(d)) return;
    ev.preventDefault();
    this.askOne(r, d);
  }
}
