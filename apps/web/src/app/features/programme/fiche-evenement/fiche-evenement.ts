import { BranchLogosComponent } from '../../../shared/branch-logos.component';
import { PlaceCardComponent } from '../../../shared/place-select/place-card.component';
import { TrajetMapComponent } from '../../../shared/trajet-map/trajet-map.component';
import { ACRONYM_HINTS } from '../../../shared/help-content';
import { ShiftChangesComponent } from '../event-mission-links/shift-changes';
import { EventMissionLinksComponent } from '../event-mission-links/event-mission-links';
import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import { TuiTabs } from '@taiga-ui/kit';
import { AuthService } from '../../../core/auth.service';
import {
  EventPreparationTask,
  ProgramChangeLogAction,
  ProgramChangeLogEntry,
  ProgramDocumentLink,
  ProgramResizePreview,
  ProgramSequence,
  ProgramSequenceDetail,
  ProgramSequenceStatus,
  ProgramSequenceTrack,
  ProgramSequenceVisibility,
  VolunteerMission,
  VolunteerMissionStatus,
  VolunteerTeam,
} from '../../../models/models';
import {
  ProgramApiService,
  VolunteerMissionsApiService,
  VolunteerTeamsApiService,
} from '../../../services/api.services';
import { SHARED_IMPORTS } from '../../../shared/shared-imports';
import { GatheringGroupsApiService } from '../../gathering-groups/gathering-groups.api';
import {
  CATEGORY_LABELS,
  GatheringGroupOption,
  GatheringRepartition,
  GROUP_STATE_LABELS,
  groupState,
  toGroupOptions,
} from '../../gathering-groups/gathering-groups.models';
import { GatheringGroupPickerComponent } from '../../gathering-groups/gathering-group-picker.component';
import { ConfirmDialogService } from '../../../shared/confirm-dialog.service';
import { TrajetsApiService } from '../../trajets/trajets.api';
import { TRAJET_STATUS_LABELS, TrajetItem } from '../../trajets/trajets.models';
import { minutesToTime, timeToMinutes } from '../schedule-time.util';
import { MarkdownEditorComponent } from '../../../shared/rich-text/markdown-editor.component';
import { RichTextComponent } from '../../../shared/rich-text/rich-text.component';

const TRACK_LABELS: Record<ProgramSequenceTrack, string> = {
  [ProgramSequenceTrack.TA]: 'Branche TA',
  [ProgramSequenceTrack.ES]: 'Branche ES',
  [ProgramSequenceTrack.COMMON]: 'Temps commun',
};

const VISIBILITY_LABELS: Record<ProgramSequenceVisibility, string> = {
  [ProgramSequenceVisibility.PUBLIC]: 'Public',
  [ProgramSequenceVisibility.INTERNAL]: 'Réservé bénévoles-coordinateurs',
};

const ACTION_LABELS: Record<ProgramChangeLogAction, string> = {
  INSERT: 'Insertion',
  UPDATE: 'Modification',
  MOVE: 'Déplacement',
  RESIZE: 'Redimensionnement',
  DELETE: 'Suppression',
  FREEZE: 'Figer',
  UNFREEZE: 'Défiger',
};

/** Présélections d'échéance relative pour les tâches de préparation. */
const OFFSET_PRESETS: { value: number; label: string }[] = [
  { value: 30, label: '30 min avant le début' },
  { value: 60, label: '1 h avant le début' },
  { value: 120, label: '2 h avant le début' },
  { value: 180, label: '3 h avant le début' },
  { value: 360, label: '6 h avant le début' },
  { value: 720, label: '12 h avant le début' },
  { value: 1440, label: '1 jour avant le début' },
  { value: 2880, label: '2 jours avant le début' },
  { value: 10080, label: '7 jours avant le début' },
];

const TABS = ['Détails', 'Missions & tâches', 'Groupes concernés', 'Documents', 'Historique'];

interface NewMissionDraft {
  title: string;
  volunteerTeamId: number | null;
  location: string;
}

interface EditDraft {
  title: string;
  notes: string;
  /** Créneau sur place (lieu structuré) ou déplacement (trajet lié). */
  lieuKind: 'place' | 'trajet';
  trajetId: number | null;
  track: ProgramSequenceTrack;
  visibility: ProgramSequenceVisibility;
  volunteerTeamId: number | null;
  minDurationMinutes: number | null;
  minMarginMinutes: number | null;
}

interface TaskDraft {
  title: string;
  dueKind: 'offset' | 'date';
  dueOffsetMinutes: number;
  dueDate: string;
  responsible: string;
}

/**
 * Fiche événement : vue complète d'un créneau du programme (détails, missions et tâches,
 * groupes concernés, documents, historique), accessible depuis le planning.
 */
@Component({
  selector: 'app-fiche-evenement',
  standalone: true,
  imports: [RichTextComponent, MarkdownEditorComponent, BranchLogosComponent, 
    PlaceCardComponent,
    TrajetMapComponent,
    ShiftChangesComponent,
    ...SHARED_IMPORTS,
    RouterLink,
    TuiTabs,
    EventMissionLinksComponent,
    GatheringGroupPickerComponent,
  ],
  templateUrl: './fiche-evenement.html',
  styleUrl: './fiche-evenement.scss',
})
export class FicheEvenementPage {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(ProgramApiService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly missionsApi = inject(VolunteerMissionsApiService);
  private readonly teamsApi = inject(VolunteerTeamsApiService);
  private readonly auth = inject(AuthService);
  private readonly gatheringApi = inject(GatheringGroupsApiService);
  private readonly trajetsApi = inject(TrajetsApiService);

  readonly ProgramSequenceStatus = ProgramSequenceStatus;
  readonly ProgramSequenceTrack = ProgramSequenceTrack;
  protected readonly acronymHints = ACRONYM_HINTS;
  readonly ProgramSequenceVisibility = ProgramSequenceVisibility;
  readonly TRACK_LABELS = TRACK_LABELS;
  readonly VISIBILITY_LABELS = VISIBILITY_LABELS;
  readonly OFFSET_PRESETS = OFFSET_PRESETS;
  readonly TABS = TABS;

  readonly canEdit = computed(() => this.auth.hasAnyRole(['ADMIN', 'COORDINATOR']));

  readonly sequenceId = signal<number | null>(null);
  readonly sequence = signal<ProgramSequenceDetail | null>(null);
  readonly tasks = signal<EventPreparationTask[]>([]);
  /** Répartitions de groupes de rassemblement rattachées à ce créneau. */
  readonly gatheringRepartitions = signal<GatheringRepartition[]>([]);
  readonly missions = signal<VolunteerMission[]>([]);
  readonly teams = signal<VolunteerTeam[]>([]);
  readonly daySequences = signal<ProgramSequence[]>([]);
  readonly logs = signal<ProgramChangeLogEntry[]>([]);
  readonly logsLoaded = signal(false);

  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly actionError = signal<string | null>(null);
  readonly busy = signal(false);

  readonly tabIndex = signal(0);
  readonly editing = signal(false);
  readonly editDraft = signal<EditDraft | null>(null);
  readonly taskDraft = signal<TaskDraft>({
    title: '',
    dueKind: 'offset',
    dueOffsetMinutes: 180,
    dueDate: '',
    responsible: '',
  });
  readonly taskFormError = signal<string | null>(null);
  readonly missionToAdd = signal<number | null>(null);
  readonly newMission = signal<NewMissionDraft | null>(null);
  readonly missionFormError = signal<string | null>(null);
  /** Tous les groupes de rassemblement (toutes répartitions), pour le sélecteur de l'onglet Groupes. */
  readonly allGatheringGroups = signal<GatheringGroupOption[]>([]);
  readonly showGroupPicker = signal(false);
  protected readonly categoryLabels = CATEGORY_LABELS;
  protected readonly stateLabels = GROUP_STATE_LABELS;
  protected readonly stateOf = groupState;
  readonly newDoc = signal<{ label: string; url: string }>({ label: '', url: '' });
  readonly docFormError = signal<string | null>(null);

  // ---- Édition des horaires via les opérations chaînées (aperçu puis validation) ----
  readonly timeEdit = signal<{ startTime: string; durationMinutes: number } | null>(null);
  private batchTargets: { id: number; durationMinutes: number }[] | null = null;
  readonly timePreview = signal<ProgramResizePreview | null>(null);
  readonly timePreviewTarget = signal<ProgramSequence | null>(null);
  readonly parallelPreview = signal<ProgramResizePreview | null>(null);
  readonly syncParallel = signal(false);
  readonly timeError = signal<string | null>(null);

  /** Onglets avec compteurs, comme la maquette validée. */
  readonly tabLabels = computed(() => {
    const sequence = this.sequence();
    if (!sequence) return TABS;
    return [
      TABS[0],
      `${TABS[1]} ${sequence.missionIds.length} · ${this.tasks().length}`,
      `${TABS[2]} ${this.linkedGatheringGroups().length}`,
      `${TABS[3]} ${sequence.documentLinks.length}`,
      TABS[4],
    ];
  });

  /** Groupes de rassemblement concernés : ceux des répartitions liées à ce créneau. */
  readonly linkedGatheringGroups = computed(() =>
    this.gatheringRepartitions().flatMap((r) =>
      r.groups.map((g) => ({ ...g, repartitionId: r.id, repartitionName: r.name })),
    ),
  );

  readonly linkedMissions = computed(() => {
    const sequence = this.sequence();
    if (!sequence) return [];
    const byId = new Map(this.missions().map((m) => [m.id, m]));
    return sequence.missionIds.map((id) => byId.get(id)).filter((m): m is VolunteerMission => !!m);
  });

  readonly availableMissions = computed(() => {
    const sequence = this.sequence();
    if (!sequence) return this.missions();
    const linked = new Set(sequence.missionIds);
    return this.missions().filter((m) => !linked.has(m.id));
  });

  /** Créneaux avant / après dans la chaîne principale et voies parallèles du même repère. */
  readonly chainContext = computed(() => {
    const sequence = this.sequence();
    if (!sequence) return { previous: null, next: null, parallels: [] as ProgramSequence[] };
    const all = this.daySequences();
    return {
      previous: all.find((s) => s.id === sequence.previousSequenceId) ?? null,
      next: all.find((s) => s.previousSequenceId === sequence.id) ?? null,
      parallels: all.filter((s) => s.anchorSequenceId === sequence.id),
    };
  });

  /** Référentiel des trajets (pour le type « déplacement »). */
  readonly trajets = signal<TrajetItem[]>([]);

  /** Trajet lié au créneau affiché, null si créneau « sur place ». */
  readonly trajetInfo = computed(() => {
    const sequence = this.sequence();
    if (!sequence?.trajetId) return null;
    return this.trajets().find((t) => t.id === sequence.trajetId) ?? null;
  });

  /** Vrai quand le créneau est plus court que la durée du trajet lié (marge incluse). */
  readonly trajetTooLong = computed(() => {
    const trajet = this.trajetInfo();
    const sequence = this.sequence();
    return (
      !!trajet && trajet.durationMinutes != null && !!sequence && sequence.durationMinutes < trajet.durationMinutes
    );
  });

  /** Trajet choisi dans le formulaire d'édition (mode déplacement). */
  readonly selectedTrajet = computed(() => {
    const draft = this.editDraft();
    if (!draft || draft.lieuKind !== 'trajet' || draft.trajetId == null) return null;
    return this.trajets().find((t) => t.id === draft.trajetId) ?? null;
  });

  /**
   * Proposition automatique : le trajet entre le lieu du créneau d'avant et celui du créneau
   * d'après (chaîne principale du jour). S'il n'existe pas, le bouton « Créer le trajet » le crée
   * en brouillon, à tracer ensuite dans l'éditeur de trajets.
   */
  readonly trajetSuggestion = computed(() => {
    const { previous, next } = this.chainContext();
    const fromId = previous?.placeId ?? null;
    const toId = next?.placeId ?? null;
    const list = this.trajets();
    let matches: TrajetItem[] = [];
    if (fromId != null && toId != null) {
      matches = list.filter((t) => t.fromPlaceId === fromId && t.toPlaceId === toId);
    } else if (fromId != null) {
      matches = list.filter((t) => t.fromPlaceId === fromId);
    } else if (toId != null) {
      matches = list.filter((t) => t.toPlaceId === toId);
    }
    return {
      fromId,
      toId,
      fromName: previous?.location ?? null,
      toName: next?.location ?? null,
      matches,
      // Pas de création quand les deux voisins sont au même lieu (un trajet y est sans objet).
      canCreate: fromId != null && toId != null && fromId !== toId && matches.length === 0,
    };
  });

  readonly dateLabel = computed(() => {
    const sequence = this.sequence();
    if (!sequence) return '';
    const [year, month, day] = sequence.eventDate.split('-').map(Number);
    return new Intl.DateTimeFormat('fr-FR', {
      weekday: 'long',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(new Date(year, month - 1, day));
  });

  constructor() {
    this.route.paramMap.subscribe((params) => {
      const id = Number(params.get('id'));
      if (!Number.isInteger(id) || id <= 0) {
        this.loadError.set('Identifiant de créneau invalide.');
        this.loading.set(false);
        return;
      }
      this.sequenceId.set(id);
      this.load(id);
    });
  }

  private load(id: number): void {
    this.loading.set(true);
    this.loadError.set(null);
    forkJoin({
      sequence: this.api.getSequence(id),
      tasks: this.api.listTasks(id),
      missions: this.missionsApi.list(),
      teams: this.teamsApi.list(),
    }).subscribe({
      next: ({ sequence, tasks, missions, teams }) => {
        this.sequence.set(sequence);
        this.tasks.set(tasks);
        this.missions.set(missions);
        this.teams.set(teams);
        this.loading.set(false);
        this.api.getDay(sequence.eventDate).subscribe({
          next: (day) => this.daySequences.set(day.sequences),
          error: () => this.daySequences.set([]),
        });
        this.trajetsApi.list().subscribe({
          next: (trajets) => this.trajets.set(trajets),
          error: () => this.trajets.set([]),
        });
        this.gatheringApi.forSequence(id).subscribe({
          next: (repartitions) => this.gatheringRepartitions.set(repartitions),
          error: () => this.gatheringRepartitions.set([]),
        });
        this.reloadGatheringOptions();
      },
      error: () => {
        this.loadError.set('Impossible de charger la fiche de ce créneau.');
        this.loading.set(false);
      },
    });
  }

  selectTab(index: number): void {
    this.tabIndex.set(index);
    const id = this.sequenceId();
    if (index === 4 && id && !this.logsLoaded()) {
      this.logsLoaded.set(true);
      this.api.getChangeLog(undefined, id).subscribe({
        next: (logs) => this.logs.set(logs),
        error: () => this.logs.set([]),
      });
    }
  }

  // ---- En-tête : figer / défiger, dupliquer ----

  toggleFreeze(): void {
    const sequence = this.sequence();
    if (!sequence || this.busy()) return;
    this.busy.set(true);
    const request =
      sequence.status === ProgramSequenceStatus.FROZEN
        ? this.api.unfreeze(sequence.id)
        : this.api.freeze(sequence.id);
    request.subscribe({
      next: () => {
        this.busy.set(false);
        this.reloadSequence();
      },
      error: () => this.fail('Le changement de fige a échoué.'),
    });
  }

  duplicate(): void {
    const sequence = this.sequence();
    if (!sequence || this.busy()) return;
    this.busy.set(true);
    this.api.duplicateSequence(sequence.id).subscribe({
      next: (copy) => {
        this.busy.set(false);
        this.router.navigate(['/programme/evenements', copy.id]);
      },
      error: () => this.fail('La duplication a échoué.'),
    });
  }

  // ---- Onglet Détails : horaires (opérations chaînées) ----

  startTimeEdit(): void {
    const sequence = this.sequence();
    if (!sequence) return;
    this.timeEdit.set({ startTime: sequence.startTime, durationMinutes: sequence.durationMinutes });
    this.timePreview.set(null);
    this.timePreviewTarget.set(null);
    this.parallelPreview.set(null);
    this.syncParallel.set(false);
    this.timeError.set(null);
  }

  cancelTimeEdit(): void {
    this.timeEdit.set(null);
    this.timePreview.set(null);
    this.timePreviewTarget.set(null);
    this.parallelPreview.set(null);
    this.timeError.set(null);
  }

  updateTimeEdit(patch: Partial<{ startTime: string; durationMinutes: number }>): void {
    const draft = this.timeEdit();
    if (draft) this.timeEdit.set({ ...draft, ...patch });
    // Toute modification invalide l'aperçu affiché.
    this.timePreview.set(null);
    this.parallelPreview.set(null);
  }

  /** Tête de chaîne : le modèle chaîné ne permet pas de décaler le premier créneau. */
  readonly isChainHead = computed(() => {
    const sequence = this.sequence();
    return !!sequence && sequence.previousSequenceId === null;
  });

  readonly startChanged = computed(() => {
    const sequence = this.sequence();
    const draft = this.timeEdit();
    return !!sequence && !!draft && draft.startTime !== sequence.startTime;
  });

  readonly durationChanged = computed(() => {
    const sequence = this.sequence();
    const draft = this.timeEdit();
    return !!sequence && !!draft && draft.durationMinutes !== sequence.durationMinutes;
  });

  private previousSequence(): ProgramSequence | null {
    const sequence = this.sequence();
    if (!sequence || sequence.previousSequenceId === null) return null;
    return this.daySequences().find((s) => s.id === sequence.previousSequenceId) ?? null;
  }

  /**
   * Aperçu du recalcul : la durée se redimensionne sur le créneau lui-même ; le décalage du
   * début se redimensionne sur le prédécesseur (même invariant que le planning). Une seule
   * opération à la fois : modifier le début OU la durée avant de prévisualiser.
   */
  previewTimeChange(): void {
    const sequence = this.sequence();
    const draft = this.timeEdit();
    if (!sequence || !draft || this.busy()) return;
    this.timeError.set(null);

    if (this.startChanged() && this.durationChanged()) {
      this.timeError.set(
        'Modifiez le début ou la durée, puis prévisualisez : les deux changements ne se valident pas ensemble.',
      );
      return;
    }
    if (!this.startChanged() && !this.durationChanged()) {
      this.timeError.set('Aucun changement à prévisualiser.');
      return;
    }

    let target: ProgramSequence | null = null;
    let newDuration = 0;
    if (this.durationChanged()) {
      target = sequence;
      newDuration = draft.durationMinutes;
    } else {
      const previous = this.previousSequence();
      if (!previous) {
        this.timeError.set(
          'Premier créneau de la chaîne : son début ne peut pas être décalé (le planning fonctionne de la même façon).',
        );
        return;
      }
      const delta = timeToMinutes(draft.startTime) - timeToMinutes(sequence.startTime);
      newDuration = previous.durationMinutes + delta;
      if (newDuration < 5) {
        this.timeError.set('Ce décalage réduirait le créneau précédent à moins de 5 minutes.');
        return;
      }
      target = previous;
    }

    const parallel =
      this.durationChanged() && this.syncParallel() ? this.chainContext().parallels[0] : null;
    this.batchTargets = null;
    if (parallel) {
      this.batchTargets = [
        { id: target.id, durationMinutes: newDuration },
        { id: parallel.id, durationMinutes: draft.durationMinutes },
      ];
      this.busy.set(true);
      this.api.previewResizeBatch(this.batchTargets).subscribe({
        next: (preview) => {
          this.timePreview.set(preview);
          this.timePreviewTarget.set(target);
          this.parallelPreview.set(null);
          this.busy.set(false);
        },
        error: () => this.failTime("L'aperçu commun a échoué. Aucune voie modifiée."),
      });
      return;
    }
    this.busy.set(true);
    this.api.previewResize(target.id, newDuration).subscribe({
      next: (preview) => {
        this.timePreview.set(preview);
        this.timePreviewTarget.set(target);
        // Voie parallèle : proposer d'appliquer la même durée, comme la note de maquette.
        const parallel =
          this.durationChanged() && this.syncParallel() ? this.chainContext().parallels[0] : null;
        if (parallel) {
          this.api.previewResize(parallel.id, draft.durationMinutes).subscribe({
            next: (parallelPreview) => {
              this.busy.set(false);
              this.parallelPreview.set(parallelPreview);
            },
            error: () => this.failTime("L'aperçu de la voie parallèle a échoué."),
          });
        } else {
          this.busy.set(false);
          this.parallelPreview.set(null);
        }
      },
      error: () => this.failTime("L'aperçu du recalcul a échoué."),
    });
  }

  applyTimeChange(): void {
    const preview = this.timePreview();
    const target = this.timePreviewTarget();
    const parallel = this.parallelPreview();
    if (!preview || !target || preview.outcome !== 'ok' || this.busy()) return;
    if (parallel && parallel.outcome !== 'ok') return;
    this.busy.set(true);
    if (this.batchTargets) {
      this.api.applyResizeBatch(this.batchTargets, preview.version).subscribe({
        next: () => {
          this.batchTargets = null;
          this.finishTimeChange();
        },
        error: () =>
          this.failTime(
            "L'aperçu commun a changé. Aucune voie modifiée : prévisualiser à nouveau.",
          ),
      });
      return;
    }
    this.api.applyResize(target.id, preview.newDurationMinutes, preview.version).subscribe({
      next: () => {
        if (parallel) {
          this.api
            .applyResize(parallel.sequenceId, parallel.newDurationMinutes, parallel.version)
            .subscribe({
              next: () => this.finishTimeChange(),
              error: () =>
                this.failTime(
                  'Le créneau a été modifié mais la voie parallèle a refusé le changement : rechargez la fiche.',
                ),
            });
        } else {
          this.finishTimeChange();
        }
      },
      error: () =>
        this.failTime("L'application a échoué (la chaîne a peut-être changé entre-temps)."),
    });
  }

  private finishTimeChange(): void {
    this.busy.set(false);
    this.cancelTimeEdit();
    this.reloadSequence();
    const sequence = this.sequence();
    if (sequence) {
      this.api.getDay(sequence.eventDate).subscribe({
        next: (day) => this.daySequences.set(day.sequences),
        error: () => undefined,
      });
    }
  }

  private failTime(message: string): void {
    this.busy.set(false);
    this.timeError.set(message);
  }

  // ---- Onglet Détails : édition ----

  startEdit(): void {
    const sequence = this.sequence();
    if (!sequence) return;
    this.editDraft.set({
      title: sequence.title,
      notes: sequence.notes ?? '',
      lieuKind: sequence.trajetId ? 'trajet' : 'place',
      trajetId: sequence.trajetId ?? null,
      track: sequence.track,
      visibility: sequence.visibility,
      volunteerTeamId: sequence.volunteerTeamId,
      minDurationMinutes: sequence.minDurationMinutes,
      minMarginMinutes: sequence.minMarginMinutes,
    });
    this.editing.set(true);
  }

  cancelEdit(): void {
    this.editing.set(false);
    this.editDraft.set(null);
  }

  trajetLabel(trajet: TrajetItem): string {
    const span =
      trajet.durationMinutes != null ? ` · ${trajet.durationMinutes} min` : ' · tracé à définir';
    return `${trajet.fromPlaceName ?? '?'} → ${trajet.toPlaceName ?? '?'}${span}`;
  }

  trajetStatusLabel(trajet: TrajetItem): string {
    return TRAJET_STATUS_LABELS[trajet.status];
  }

  trajetDistanceLabel(trajet: TrajetItem): string {
    return trajet.distanceM != null
      ? `${(trajet.distanceM / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} km`
      : '';
  }

  trajetDurationLabel(trajet: TrajetItem): string {
    if (trajet.walkMinutes == null || trajet.durationMinutes == null) return '';
    return `Marche ${trajet.walkMinutes} min, avec marge ${trajet.durationMinutes} min`;
  }

  isSuggestedTrajet(trajet: TrajetItem): boolean {
    return this.trajetSuggestion().matches.some((m) => m.id === trajet.id);
  }

  /** Crée le trajet suggéré (brouillon sans tracé) entre les lieux d'avant et d'après, puis le lie. */
  createSuggestedTrajet(): void {
    const suggestion = this.trajetSuggestion();
    const draft = this.editDraft();
    if (!draft || suggestion.fromId == null || suggestion.toId == null || this.busy()) return;
    const name = `${suggestion.fromName ?? 'Départ'} vers ${suggestion.toName ?? 'Arrivée'}`;
    this.busy.set(true);
    this.trajetsApi
      .create({
        name,
        fromPlaceId: suggestion.fromId,
        toPlaceId: suggestion.toId,
        status: 'DRAFT',
        coordinates: null,
        waypoints: null,
        steps: [],
        vigilances: [],
        posts: [],
        walkSpeedKmh: 3,
        marginMinutes: 10,
        notes: null,
      })
      .subscribe({
        next: (created) => {
          this.busy.set(false);
          this.trajets.update((list) => [...list, created]);
          this.updateEditDraft({ trajetId: created.id });
        },
        error: () => {
          this.busy.set(false);
          this.actionError.set('La création du trajet a échoué.');
        },
      });
  }

  /** Préremplit la durée du créneau avec la durée du trajet lié (marge incluse). */
  applyTrajetDuration(): void {
    const trajet = this.trajetInfo();
    if (!trajet || trajet.durationMinutes == null) return;
    if (!this.timeEdit()) this.startTimeEdit();
    this.updateTimeEdit({ durationMinutes: trajet.durationMinutes });
  }

  updateEditDraft(patch: Partial<EditDraft>): void {
    const draft = this.editDraft();
    if (draft) this.editDraft.set({ ...draft, ...patch });
  }

  saveEdit(): void {
    const sequence = this.sequence();
    const draft = this.editDraft();
    if (!sequence || !draft || this.busy()) return;
    if (!draft.title.trim()) {
      this.actionError.set('Le titre est obligatoire.');
      return;
    }
    if (draft.lieuKind === 'trajet' && draft.trajetId == null) {
      this.actionError.set('Choisissez un trajet pour ce déplacement.');
      return;
    }
    this.busy.set(true);
    this.api
      .updateSequence(sequence.id, {
        title: draft.title.trim(),
        notes: draft.notes.trim() || null,
        track: draft.track,
        visibility: draft.visibility,
        volunteerTeamId: draft.volunteerTeamId,
        minDurationMinutes: draft.minDurationMinutes,
        minMarginMinutes: draft.minMarginMinutes,
        // Déplacement : lie le trajet et détache le lieu structuré (la ligne d'agenda reste).
        // Sur place : détache le trajet, le lieu se change depuis l'agenda comme avant.
        ...(draft.lieuKind === 'trajet'
          ? { trajetId: draft.trajetId, placeId: null as null }
          : { trajetId: null as null }),
      })
      .subscribe({
        next: () => {
          this.busy.set(false);
          this.editing.set(false);
          this.editDraft.set(null);
          this.reloadSequence();
        },
        error: () => this.fail("L'enregistrement a échoué."),
      });
  }

  // ---- Onglet Missions & tâches ----

  addMission(): void {
    const sequence = this.sequence();
    const missionId = this.missionToAdd();
    if (!sequence || !missionId || this.busy()) return;
    this.patchSequence({ missionIds: [...sequence.missionIds, missionId] }, () =>
      this.missionToAdd.set(null),
    );
  }

  removeMission(missionId: number): void {
    const sequence = this.sequence();
    if (!sequence || this.busy()) return;
    this.patchSequence({ missionIds: sequence.missionIds.filter((id) => id !== missionId) });
  }

  startNewMission(): void {
    const sequence = this.sequence();
    this.newMission.set({
      title: '',
      volunteerTeamId: sequence?.volunteerTeamId ?? null,
      location: sequence?.location ?? '',
    });
    this.missionFormError.set(null);
  }

  cancelNewMission(): void {
    this.newMission.set(null);
  }

  updateNewMission(patch: Partial<NewMissionDraft>): void {
    const draft = this.newMission();
    if (draft) this.newMission.set({ ...draft, ...patch });
  }

  /** Crée une mission bénévole (brouillon) puis la lie à ce créneau. */
  createAndLinkMission(): void {
    const sequence = this.sequence();
    const draft = this.newMission();
    if (!sequence || !draft || this.busy()) return;
    const title = draft.title.trim();
    if (!title) {
      this.missionFormError.set('Le titre de la mission est obligatoire.');
      return;
    }
    this.busy.set(true);
    this.missionsApi
      .create({
        title,
        description: '',
        volunteerTeamId: draft.volunteerTeamId,
        location: draft.location.trim(),
        responsibleVolunteerId: null,
        status: VolunteerMissionStatus.DRAFT,
        isOptional: false,
      })
      .subscribe({
        next: (mission) => {
          this.missions.set([...this.missions(), mission]);
          this.newMission.set(null);
          this.patchSequence({ missionIds: [...(this.sequence()?.missionIds ?? []), mission.id] });
        },
        error: () => this.fail('La création de la mission a échoué.'),
      });
  }

  addTask(): void {
    const sequence = this.sequence();
    const draft = this.taskDraft();
    if (!sequence || this.busy()) return;
    const title = draft.title.trim();
    if (!title) {
      this.taskFormError.set('Le titre de la tâche est obligatoire.');
      return;
    }
    if (draft.dueKind === 'date' && !draft.dueDate) {
      this.taskFormError.set('Choisissez une date ou une échéance relative.');
      return;
    }
    this.taskFormError.set(null);
    this.busy.set(true);
    this.api
      .createTask(sequence.id, {
        title,
        dueOffsetMinutes: draft.dueKind === 'offset' ? draft.dueOffsetMinutes : null,
        dueDate: draft.dueKind === 'date' ? draft.dueDate : null,
        responsible: draft.responsible.trim() || null,
      })
      .subscribe({
        next: (task) => {
          this.busy.set(false);
          this.tasks.set([...this.tasks(), task]);
          this.taskDraft.set({
            title: '',
            dueKind: 'offset',
            dueOffsetMinutes: 180,
            dueDate: '',
            responsible: '',
          });
        },
        error: () => this.fail("L'ajout de la tâche a échoué."),
      });
  }

  toggleTask(task: EventPreparationTask): void {
    const sequence = this.sequence();
    if (!sequence || this.busy()) return;
    this.busy.set(true);
    this.api.updateTask(sequence.id, task.id, { isDone: !task.isDone }).subscribe({
      next: (updated) => {
        this.busy.set(false);
        this.tasks.set(this.tasks().map((t) => (t.id === task.id ? updated : t)));
      },
      error: () => this.fail('La mise à jour de la tâche a échoué.'),
    });
  }

  removeTask(task: EventPreparationTask): void {
    const sequence = this.sequence();
    if (!sequence || this.busy()) return;
    this.busy.set(true);
    this.api.deleteTask(sequence.id, task.id).subscribe({
      next: () => {
        this.busy.set(false);
        this.tasks.set(this.tasks().filter((t) => t.id !== task.id));
      },
      error: () => this.fail('La suppression de la tâche a échoué.'),
    });
  }

  taskDueLabel(task: EventPreparationTask): string {
    if (task.dueDate) {
      const [year, month, day] = task.dueDate.split('-').map(Number);
      const label = new Intl.DateTimeFormat('fr-FR', {
        day: '2-digit',
        month: '2-digit',
      }).format(new Date(year, month - 1, day));
      return `Le ${label}`;
    }
    const minutes = task.dueOffsetMinutes ?? 0;
    if (minutes % 1440 === 0) {
      const days = minutes / 1440;
      return `${days} jour${days > 1 ? 's' : ''} avant le début`;
    }
    if (minutes % 60 === 0) return `${minutes / 60} h avant le début`;
    return `${minutes} min avant le début`;
  }

  // ---- Onglet Groupes concernés ----

  /** Recharge les groupes proposables et les répartitions liées (après lien ou retrait). */
  private reloadGatheringOptions(): void {
    this.gatheringApi.list().subscribe({
      next: (repartitions) => this.allGatheringGroups.set(toGroupOptions(repartitions)),
      error: () => this.allGatheringGroups.set([]),
    });
  }

  private reloadLinkedGroups(): void {
    const id = this.sequenceId();
    if (!id) return;
    this.gatheringApi.forSequence(id).subscribe({
      next: (repartitions) => this.gatheringRepartitions.set(repartitions),
      error: () => this.gatheringRepartitions.set([]),
    });
    this.reloadGatheringOptions();
  }

  /** Lie CE groupe (et lui seul) à ce créneau ; ses autres liens et ceux des autres groupes restent. */
  linkGatheringGroup(option: GatheringGroupOption): void {
    const sequence = this.sequence();
    if (!sequence || this.busy()) return;
    this.busy.set(true);
    this.gatheringApi.linkSequence(option.groupId, sequence.id).subscribe({
      next: () => {
        this.busy.set(false);
        this.reloadLinkedGroups();
      },
      error: (err) => this.fail(err?.error?.message || 'Le lien du groupe avec ce créneau a échoué.'),
    });
  }

  /** Retire le lien d'un seul groupe avec ce créneau (le groupe et ses autres créneaux sont conservés). */
  unlinkGatheringGroup(groupId: number): void {
    const sequence = this.sequence();
    if (!sequence || this.busy()) return;
    this.busy.set(true);
    this.gatheringApi.unlinkSequence(groupId, sequence.id).subscribe({
      next: () => {
        this.busy.set(false);
        this.reloadLinkedGroups();
      },
      error: (err) => this.fail(err?.error?.message || 'Le retrait du lien a échoué.'),
    });
  }

  // ---- Onglet Documents ----

  addDocument(): void {
    const sequence = this.sequence();
    const draft = this.newDoc();
    if (!sequence || this.busy()) return;
    const label = draft.label.trim();
    const url = draft.url.trim();
    if (!label || !url) {
      this.docFormError.set('Le libellé et le lien sont obligatoires.');
      return;
    }
    this.docFormError.set(null);
    this.patchSequence({ documentLinks: [...sequence.documentLinks, { label, url }] }, () =>
      this.newDoc.set({ label: '', url: '' }),
    );
  }

  removeDocument(doc: ProgramDocumentLink): void {
    const sequence = this.sequence();
    if (!sequence || this.busy()) return;
    this.patchSequence({
      documentLinks: sequence.documentLinks.filter((d) => d !== doc),
    });
  }

  // ---- Onglet Historique ----

  actionLabel(action: ProgramChangeLogAction): string {
    return ACTION_LABELS[action];
  }

  logDateLabel(entry: ProgramChangeLogEntry): string {
    return this.dateTimeLabel(entry.createdAt);
  }

  dateTimeLabel(iso: string): string {
    return new Intl.DateTimeFormat('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  }

  // ---- Internes ----

  private patchSequence(
    payload: Parameters<ProgramApiService['updateSequence']>[1],
    after?: () => void,
  ): void {
    const sequence = this.sequence();
    if (!sequence) return;
    this.busy.set(true);
    this.api.updateSequence(sequence.id, payload).subscribe({
      next: () => {
        this.busy.set(false);
        after?.();
        this.reloadSequence();
      },
      error: () => this.fail("L'enregistrement a échoué."),
    });
  }

  private reloadSequence(): void {
    const id = this.sequenceId();
    if (!id) return;
    this.api.getSequence(id).subscribe({
      next: (sequence) => this.sequence.set(sequence),
      error: () => undefined,
    });
  }

  private fail(message: string): void {
    this.busy.set(false);
    this.actionError.set(message);
  }

  dismissError(): void {
    this.actionError.set(null);
  }
}
