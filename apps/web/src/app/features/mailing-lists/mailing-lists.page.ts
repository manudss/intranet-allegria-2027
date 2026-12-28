import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { TuiButton } from '@taiga-ui/core';
import { firstValueFrom } from 'rxjs';
import { TuiBadge } from '@taiga-ui/kit';
import type { MailingListOverview, MailingListOverviewEntry } from '../../models/models';
import {
  MailingListsApiService,
  type MailingListSyncState,
} from '../../services/api.services';
import { LoadingSkeletonComponent } from '../../shared/loading-skeleton.component';
import { PageLayoutComponent } from '../../shared/ui-components';

type Group = {
  commission: MailingListOverviewEntry;
  subCommissions: MailingListOverviewEntry[];
};

type Draft = { policy: string; audience: string; digest: boolean };

const POLICIES: readonly { value: string; label: string }[] = [
  { value: 'team-discussion', label: "Discussion d'équipe" },
  { value: 'moderated-broadcast', label: 'Diffusion modérée' },
  { value: 'copil-broadcast', label: 'Diffusion COPIL' },
];

const AUDIENCES: readonly { value: string; label: string }[] = [
  { value: 'only-team', label: "L'équipe seule" },
  { value: 'team-and-descendants', label: 'Le nœud et ses sous-commissions' },
  { value: 'preparation-instance', label: 'Responsables du nœud' },
  { value: 'preparation-branch', label: 'Préparation de la branche' },
  { value: 'operational-branch', label: 'Diffusion Jour J de la branche' },
  { value: 'all-volunteers', label: 'Tous les bénévoles' },
];

const REASONS: Record<string, string> = {
  'inactive-team': 'Nœud désactivé',
  'inactive-manager-team': 'Nœud gestionnaire désactivé',
  'day-of-source-unavailable': 'Source Jour J indisponible',
  'no-managers': 'Aucun responsable rattaché',
  'manager-outside-audience': "Un responsable n'est pas dans l'audience",
  'shared-address': 'Adresse partagée par deux bénévoles',
  'unverified-address': 'Sans compte à adresse confirmée',
  'unverified-manager': 'Responsable sans compte à adresse confirmée',
  'equipe-hors-organigramme': "Nœud hors organigramme",
  'gestionnaire-hors-organigramme': 'Gestionnaire hors organigramme',
  'gestionnaire-hors-branche': 'Gestionnaire hors de la branche',
  'espace-adresses-indisponible': "Espace d'adresses non configuré",
  'instantane-incoherent': 'Organigramme incohérent, instantané refusé',
};

/**
 * Liste les commissions et sous-commissions avec leur adresse de diffusion, leur état et leurs
 * blocages, et pilote la synchronisation Mailman : état réel de la boucle, synchronisation à la
 * demande, reconstruction complète après confirmation. Aucun mail ne sort de l'installation :
 * ni relais SMTP ni MX, et l'écran le dit plutôt que de le laisser croire.
 */
@Component({
  selector: 'app-mailing-lists',
  standalone: true,
  imports: [NgTemplateOutlet, PageLayoutComponent, LoadingSkeletonComponent, TuiButton, TuiBadge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-page-layout
      title="Listes de diffusion"
      description="Les adresses de diffusion des commissions et sous-commissions, calculées à partir de l'organigramme des bénévoles."
    >
      <div class="actions">
        <button tuiButton type="button" size="m" (click)="reload()">Actualiser</button>
        <button
          tuiButton
          type="button"
          size="m"
          appearance="secondary"
          [disabled]="busy()"
          (click)="installReference()"
        >
          Installer les listes de référence
        </button>
      </div>

      @if (message()) {
        <p class="message" role="status">{{ message() }}</p>
      }

      @if (overview(); as data) {
        @if (!data.namespace.ready) {
          <p class="warning" role="alert">
            Espace d'adresses non configuré ({{ data.namespace.error }}). Les alias ne peuvent pas
            être calculés, donc aucune liste ne peut être ouverte.
          </p>
        } @else {
          <p class="namespace">
            Domaine des listes : <code>{{ data.namespace.domain }}</code>
            @if (data.namespace.instance) {
              <span> · recette « {{ data.namespace.instance }} »</span>
            }
          </p>
        }

        <p class="notice">
          Aucun mail ne sort de cette installation : il n'y a ni relais SMTP ni MX. Cet écran
          installe les listes dans Mailman et tient leurs membres à jour, rien de plus.
        </p>

        <section class="sync">
          <h2>Synchronisation Mailman</h2>
          @if (syncState(); as sync) {
            <p class="facts">
              @if (!sync.enabled) {
                La synchronisation n'est pas activée sur cet environnement : aucune liste ne peut
                être installée dans Mailman.
              } @else if (!sync.lastPassAt) {
                La boucle est activée mais n'a encore jamais tourné.
              } @else if (sync.stale) {
                La boucle s'est arrêtée : dernier passage le {{ formatDate(sync.lastPassAt) }}.
              } @else {
                Boucle active, dernier passage le {{ formatDate(sync.lastPassAt) }} ({{
                  sync.lastStatus ?? 'inconnu'
                }}), toutes les {{ sync.intervalSeconds }} secondes.
              }
            </p>
          } @else {
            <p class="facts">État de la boucle indisponible pour le moment.</p>
          }

          <p class="facts">
            À installer : {{ recap().ready }} liste(s) ouverte(s) et prête(s) ·
            {{ recap().recipients }} destinataire(s) ·
            {{ recap().excluded }} personne(s) sans compte confirmé ·
            {{ recap().blocked }} liste(s) bloquée(s).
          </p>

          <div class="row-actions">
            <button
              tuiButton
              type="button"
              size="s"
              [disabled]="busy() || !syncEnabled()"
              (click)="requestSync('sync')"
            >
              Synchroniser maintenant
            </button>
            <button
              tuiButton
              type="button"
              size="s"
              appearance="secondary"
              [disabled]="busy() || !syncEnabled()"
              (click)="startRecreate()"
            >
              Tout recréer
            </button>
          </div>

          @if (confirmingRecreate()) {
            <div class="confirm" role="group" aria-label="Confirmer la reconstruction">
              <p>
                Tout recréer réinstalle dans Mailman les {{ recap().ready }} liste(s) ouverte(s) et
                prête(s) et réécrit leurs {{ recap().recipients }} destinataire(s). Les listes
                fermées ou bloquées ne sont pas touchées, aucune liste n'est supprimée du noyau.
              </p>
              <div class="row-actions">
                <button tuiButton type="button" size="s" [disabled]="busy()" (click)="confirmRecreate()">
                  Confirmer la reconstruction
                </button>
                <button tuiButton type="button" size="s" appearance="flat" (click)="cancelRecreate()">
                  Annuler
                </button>
              </div>
            </div>
          }

          @if (lastRuns().length) {
            <ul class="runs">
              @for (run of lastRuns(); track run.id) {
                <li>
                  {{ run.mode === 'recreate' ? 'Reconstruction' : 'Synchronisation' }} demandée le
                  {{ formatDate(run.requestedAt) }} : {{ run.status }},
                  {{ run.listsDone }}/{{ run.listsTotal }} liste(s)
                  @if (run.errorCode) {
                    · {{ run.errorCode }}
                  }
                </li>
              }
            </ul>
          }
        </section>

        @if (data.candidates.length) {
          <form class="creator" (submit)="createList($event)">
            <label>
              Ajouter une liste sur
              <select [value]="candidate() ?? ''" (change)="setCandidate($event)">
                @for (choice of data.candidates; track choice.teamId) {
                  <option [value]="choice.teamId">
                    {{ choice.name }} ({{ kindLabel(choice.kind) }})
                  </option>
                }
              </select>
            </label>
            <button tuiButton type="submit" size="s" [disabled]="busy()">Créer la liste</button>
          </form>
        }

        <p class="totals">
          {{ data.totals.configured }} listes · {{ data.totals.ready }} prêtes ·
          {{ data.totals.blocked }} bloquées · {{ data.totals.enabled }} ouvertes
        </p>

        <section class="group">
          <h2>Pilotage</h2>
          @for (entry of copil(); track entry.id) {
            <ng-container [ngTemplateOutlet]="row" [ngTemplateOutletContext]="{ $implicit: entry }" />
          }
          @if (!copil().length) {
            <p class="empty">Aucune liste de pilotage installée.</p>
          }
        </section>

        @for (group of groups(); track group.commission.id) {
          <section class="group">
            <h2>{{ group.commission.teamName }}</h2>
            <ng-container
              [ngTemplateOutlet]="row"
              [ngTemplateOutletContext]="{ $implicit: group.commission }"
            />
            @for (child of group.subCommissions; track child.id) {
              <div class="child">
                <ng-container [ngTemplateOutlet]="row" [ngTemplateOutletContext]="{ $implicit: child }" />
              </div>
            }
          </section>
        }
      } @else if (loading()) {
        <app-loading-skeleton variant="cards" />
      } @else if (error()) {
        <p class="warning" role="alert">Impossible de charger les listes. Réessaie dans un instant.</p>
      }

      <ng-template #row let-entry>
        <article class="list" [class.list--blocked]="entry.blocked.length > 0">
          <header>
            <div class="identity">
              <strong>{{ entry.teamName }}</strong>
              <code>{{ entry.address ?? entry.localPart }}</code>
            </div>
            <div class="badges">
              @if (entry.enabled) {
                <span tuiBadge appearance="positive">Ouverte</span>
              } @else if (entry.ready) {
                <span tuiBadge appearance="info">Prête</span>
              } @else {
                <span tuiBadge appearance="negative">Bloquée</span>
              }
            </div>
          </header>

          <p class="facts">
            {{ policyLabel(entry.policy) }} · {{ audienceLabel(entry.audience) }} ·
            @if (entry.recipients !== null) {
              {{ entry.recipients }} destinataires
            } @else {
              destinataires indisponibles
            }
            · {{ entry.managers }} responsable(s)
            @if (entry.weeklyDigestEnabled) {
              · récapitulatif hebdomadaire
            }
          </p>

          @if (entry.excluded.length) {
            <p class="excluded">
              @for (reason of entry.excluded; track reason.reason) {
                {{ reasonLabel(reason.reason) }} : {{ reason.count }}
              }
            </p>
          }

          @if (entry.blocked.length) {
            <ul class="blocked">
              @for (reason of entry.blocked; track reason.reason) {
                <li>{{ reasonLabel(reason.reason) }} ({{ reason.count }})</li>
              }
            </ul>
          }

          <div class="row-actions">
            <button tuiButton type="button" size="s" appearance="flat" (click)="startEdit(entry)">
              Régler
            </button>
            <button
              tuiButton
              type="button"
              size="s"
              appearance="flat"
              [disabled]="busy() || (!entry.enabled && !entry.ready)"
              (click)="toggle(entry)"
            >
              {{ entry.enabled ? "Fermer l'envoi" : "Ouvrir l'envoi" }}
            </button>
          </div>

          @if (editing() === entry.id) {
            <form class="editor" (submit)="save($event, entry)">
              <label>
                Politique
                <select [value]="draft().policy" (change)="setDraft('policy', $event)">
                  @for (policy of policies; track policy.value) {
                    <option [value]="policy.value">{{ policy.label }}</option>
                  }
                </select>
              </label>
              <label>
                Audience
                <select [value]="draft().audience" (change)="setDraft('audience', $event)">
                  @for (audience of audiences; track audience.value) {
                    <option [value]="audience.value">{{ audience.label }}</option>
                  }
                </select>
              </label>
              <label class="check">
                <input
                  type="checkbox"
                  [checked]="draft().digest"
                  (change)="setDraftDigest($event)"
                />
                Récapitulatif hebdomadaire
              </label>
              <div class="editor-actions">
                <button tuiButton type="submit" size="s" [disabled]="busy()">Enregistrer</button>
                <button tuiButton type="button" size="s" appearance="flat" (click)="cancelEdit()">
                  Annuler
                </button>
              </div>
            </form>
          }
        </article>
      </ng-template>
    </app-page-layout>
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .actions {
        display: flex;
        flex-wrap: wrap;
        gap: 0.5rem;
        margin-block-end: 1rem;
      }
      .message {
        color: var(--tui-text-positive);
      }
      .warning {
        padding: 0.75rem 1rem;
        border-radius: 0.75rem;
        background: var(--tui-background-accent-opposite-hover);
      }
      .namespace,
      .totals {
        color: var(--tui-text-secondary);
      }
      .notice {
        padding: 0.75rem 1rem;
        border-radius: 0.75rem;
        background: var(--tui-background-neutral-1);
      }
      .group {
        margin-block-start: 1.5rem;
      }
      .group h2 {
        font-size: 1.05rem;
        margin-block: 0 0.5rem;
      }
      .list {
        padding: 0.85rem 1rem;
        border: 1px solid var(--tui-border-normal);
        border-radius: 0.75rem;
        margin-block-end: 0.5rem;
      }
      .list--blocked {
        border-color: var(--tui-border-error);
      }
      .list header {
        display: flex;
        flex-wrap: wrap;
        gap: 0.5rem;
        align-items: baseline;
        justify-content: space-between;
      }
      .identity {
        display: flex;
        flex-wrap: wrap;
        gap: 0.6rem;
        align-items: baseline;
      }
      .identity code {
        font-size: 0.85rem;
        color: var(--tui-text-secondary);
      }
      .facts {
        margin-block: 0.35rem 0;
        color: var(--tui-text-secondary);
        font-size: 0.9rem;
      }
      .excluded {
        margin-block: 0.25rem 0;
        font-size: 0.85rem;
        color: var(--tui-text-secondary);
      }
      .blocked {
        margin-block: 0.35rem 0;
        padding-inline-start: 1.1rem;
        color: var(--tui-text-negative);
        font-size: 0.9rem;
      }
      .row-actions {
        display: flex;
        gap: 0.25rem;
        margin-block-start: 0.35rem;
      }
      .child {
        margin-inline-start: 1.25rem;
      }
      .editor {
        display: flex;
        flex-wrap: wrap;
        gap: 0.75rem;
        align-items: end;
        margin-block-start: 0.5rem;
        padding-block-start: 0.5rem;
        border-block-start: 1px dashed var(--tui-border-normal);
      }
      .editor label {
        display: grid;
        gap: 0.25rem;
        font-size: 0.85rem;
      }
      .editor select {
        padding: 0.35rem 0.5rem;
        border-radius: 0.5rem;
        border: 1px solid var(--tui-border-normal);
        background: var(--tui-background-base);
      }
      .editor .check {
        display: flex;
        gap: 0.4rem;
        align-items: center;
      }
      .creator {
        display: flex;
        flex-wrap: wrap;
        gap: 0.75rem;
        align-items: end;
        padding: 0.75rem 1rem;
        border: 1px dashed var(--tui-border-normal);
        border-radius: 0.75rem;
        margin-block: 0.75rem;
      }
      .creator label {
        display: grid;
        gap: 0.25rem;
        font-size: 0.85rem;
      }
      .creator select {
        padding: 0.35rem 0.5rem;
        border-radius: 0.5rem;
        border: 1px solid var(--tui-border-normal);
        background: var(--tui-background-base);
      }
      .editor-actions {
        display: flex;
        gap: 0.25rem;
      }
      .empty {
        color: var(--tui-text-secondary);
      }
    `,
  ],
})
export class MailingListsPage {
  private readonly api = inject(MailingListsApiService);

  protected readonly overview = signal<MailingListOverview | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal(false);
  protected readonly busy = signal(false);
  protected readonly editing = signal<number | null>(null);
  protected readonly draft = signal<Draft>({
    policy: 'moderated-broadcast',
    audience: 'team-and-descendants',
    digest: false,
  });
  protected readonly message = signal('');
  protected readonly candidate = signal<number | null>(null);
  protected readonly syncState = signal<MailingListSyncState | null>(null);
  protected readonly confirmingRecreate = signal(false);

  protected readonly syncEnabled = computed(() => this.syncState()?.enabled === true);
  protected readonly lastRuns = computed(() => (this.syncState()?.runs ?? []).slice(0, 3));

  /** Ce qu'une synchronisation installerait maintenant, sans toucher au noyau. */
  protected readonly recap = computed(() => {
    const lists = this.overview()?.lists ?? [];
    const open = lists.filter((entry) => entry.enabled && entry.ready);
    return {
      ready: open.length,
      recipients: open.reduce((total, entry) => total + (entry.recipients ?? 0), 0),
      excluded: lists.reduce(
        (total, entry) => total + entry.excluded.reduce((sum, reason) => sum + reason.count, 0),
        0,
      ),
      blocked: lists.filter((entry) => entry.blocked.length > 0).length,
    };
  });

  protected readonly policies = POLICIES;
  protected readonly audiences = AUDIENCES;

  protected readonly copil = computed(
    () => this.overview()?.lists.filter((entry) => entry.teamKind === 'COPIL') ?? [],
  );
  protected readonly groups = computed<Group[]>(() => {
    const lists = this.overview()?.lists ?? [];
    return lists
      .filter((entry) => entry.teamKind === 'COMMISSION')
      .map((commission) => ({
        commission,
        subCommissions: lists.filter(
          (entry) =>
            entry.teamKind === 'SUB_COMMISSION' && entry.parentTeamId === commission.teamId,
        ),
      }));
  });

  constructor() {
    void this.reload();
  }

  protected async reload() {
    this.loading.set(true);
    this.error.set(false);
    // Les deux lectures partent ensemble ; l'etat de la boucle est un complement, il ne peut
    // jamais empecher la page de s'afficher ni la rendre muette s'il manque.
    void this.refreshSync();
    try {
      const data = await firstValueFrom(this.api.overview());
      this.overview.set(data);
      this.candidate.set(data.candidates[0]?.teamId ?? null);
    } catch {
      this.error.set(true);
    } finally {
      this.loading.set(false);
    }
  }

  private async refreshSync() {
    try {
      this.syncState.set(await firstValueFrom(this.api.syncStatus()));
    } catch {
      this.syncState.set(null);
    }
  }

  /** Demande une synchronisation ou une reconstruction ; la boucle fait le reste. */
  protected async requestSync(mode: 'sync' | 'recreate') {
    this.busy.set(true);
    this.message.set('');
    try {
      const result = await firstValueFrom(this.api.requestSync(mode));
      this.confirmingRecreate.set(false);
      this.message.set(
        mode === 'sync'
          ? `Synchronisation demandée pour ${result.lists} liste(s).`
          : `Reconstruction demandée pour ${result.lists} liste(s).`,
      );
      await this.reload();
    } catch (error) {
      const code = (error as { error?: { message?: string } }).error?.message;
      this.message.set(
        code === 'synchronisation-non-activee'
          ? "La synchronisation n'est pas activée sur cet environnement : la demande est refusée."
          : 'La demande a été refusée.',
      );
    } finally {
      this.busy.set(false);
    }
  }

  protected startRecreate() {
    this.message.set('');
    this.confirmingRecreate.set(true);
  }

  protected cancelRecreate() {
    this.confirmingRecreate.set(false);
  }

  protected async confirmRecreate() {
    await this.requestSync('recreate');
  }

  protected formatDate(value: string | null): string {
    if (!value) return 'date inconnue';
    return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' }).format(
      new Date(value),
    );
  }

  protected setCandidate(event: Event) {
    this.candidate.set(Number((event.target as HTMLSelectElement).value));
  }

  protected async createList(event: Event) {
    event.preventDefault();
    const teamId = this.candidate();
    if (teamId === null) return;
    this.busy.set(true);
    this.message.set('');
    try {
      const created = await firstValueFrom(this.api.create(teamId));
      this.message.set(`Liste créée : ${created.localPart}.`);
      await this.reload();
    } catch {
      this.message.set('La création a été refusée : ce nœud est peut-être déjà équipé.');
    } finally {
      this.busy.set(false);
    }
  }

  protected kindLabel(kind: string): string {
    return (
      { COPIL: 'pilotage', COMMISSION: 'commission', SUB_COMMISSION: 'sous-commission', TEAM: 'équipe Jour J' } as Record<string, string>
    )[kind] ?? kind;
  }

  protected async installReference() {
    this.busy.set(true);
    this.message.set('');
    try {
      const result = await firstValueFrom(this.api.installReference());
      this.message.set(
        result.created === 0
          ? 'Toutes les listes de référence existent déjà.'
          : `${result.created} liste(s) de référence installée(s).`,
      );
      await this.reload();
    } catch {
      this.message.set("L'installation des listes de référence a échoué.");
    } finally {
      this.busy.set(false);
    }
  }

  protected async toggle(entry: MailingListOverviewEntry) {
    this.busy.set(true);
    this.message.set('');
    try {
      await firstValueFrom(this.api.setEnabled(entry.id, !entry.enabled));
      this.message.set(
        entry.enabled ? `Envoi fermé pour ${entry.teamName}.` : `Envoi ouvert pour ${entry.teamName}.`,
      );
      await this.reload();
    } catch (error) {
      const reasons = (error as { error?: { reasons?: { reason: string }[] } }).error?.reasons;
      this.message.set(
        reasons?.length
          ? `Impossible d'ouvrir : ${reasons.map((item) => this.reasonLabel(item.reason)).join(', ')}.`
          : "Le changement d'état a échoué.",
      );
    } finally {
      this.busy.set(false);
    }
  }

  protected startEdit(entry: MailingListOverviewEntry) {
    this.editing.set(entry.id);
    this.draft.set({
      policy: entry.policy,
      audience: entry.audience,
      digest: entry.weeklyDigestEnabled,
    });
  }

  protected cancelEdit() {
    this.editing.set(null);
  }

  protected setDraft(field: 'policy' | 'audience', event: Event) {
    const value = (event.target as HTMLSelectElement).value;
    this.draft.update((draft) => ({ ...draft, [field]: value }));
  }

  protected setDraftDigest(event: Event) {
    const checked = (event.target as HTMLInputElement).checked;
    this.draft.update((draft) => ({ ...draft, digest: checked }));
  }

  protected async save(event: Event, entry: MailingListOverviewEntry) {
    event.preventDefault();
    this.busy.set(true);
    this.message.set('');
    try {
      await firstValueFrom(
        this.api.update(entry.id, {
          policy: this.draft().policy,
          audience: this.draft().audience,
          weeklyDigestEnabled: this.draft().digest,
        }),
      );
      this.editing.set(null);
      this.message.set(`Réglage enregistré pour ${entry.teamName}.`);
      await this.reload();
    } catch {
      this.message.set('Ce réglage est refusé : politique et audience ne vont pas ensemble.');
    } finally {
      this.busy.set(false);
    }
  }

  protected policyLabel(policy: string): string {
    return POLICIES.find((item) => item.value === policy)?.label ?? policy;
  }

  protected audienceLabel(audience: string): string {
    return AUDIENCES.find((item) => item.value === audience)?.label ?? audience;
  }

  protected reasonLabel(reason: string): string {
    return REASONS[reason] ?? reason;
  }
}
