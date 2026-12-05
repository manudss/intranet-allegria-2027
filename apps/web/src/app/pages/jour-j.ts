import { PlaceCardComponent } from '../shared/place-select/place-card.component';
import { DatePipe, NgClass, NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { finalize } from 'rxjs';
import { AuthService } from '../core/auth.service';
import {
  DashboardGlobalSummary,
  DashboardLocationRow,
  DashboardShiftsByStatus,
  DashboardTeamSummary,
  DashboardTimeline,
  DashboardTimelineShift,
  DashboardTodoList,
  DashboardWhoDoesWhatResult,
  VolunteerShiftStatus,
  VolunteerTeam,
  VolunteerTeamType,
} from '../models/models';
import { PlacesApiService } from '../features/places/places.api';
import { PlaceListItem } from '../features/places/places.models';
import {
  DashboardFilters,
  OperationalDashboardApiService,
  VolunteerMissionsApiService,
  VolunteerTeamsApiService,
  VolunteerTeamTypesApiService,
} from '../services/api.services';
import { buildEventDateOptions } from '../shared/event-date-selector/event-date.utils';
import {
  ALLEGRIA_2027_EVENT_DATES,
  EventDateConfig,
} from '../shared/event-date-selector/event-date.config';
import {
  EVENT_DATE_VALUE_PROVIDER,
  EventDateSelectorComponent,
} from '../shared/event-date-selector/event-date-selector.component';
import { SHARED_IMPORTS } from '../shared/shared-imports';

type Tab = 'missions' | 'teams' | 'locations' | 'who' | 'alerts';
<<<<<<< HEAD
type View = 'overview' | 'timeline' | 'details';
=======
import { JourJSkeletonComponent } from './jour-j-skeleton.component';

type View = 'overview' | 'details';
>>>>>>> feat/jour-j-vue-ensemble

const DEFAULT_REFRESH_MS = 60_000;

const SHIFT_STATUS_LABELS: Record<VolunteerShiftStatus, string> = {
  [VolunteerShiftStatus.TODO]: 'À faire',
  [VolunteerShiftStatus.ASSIGNED]: 'Assigné',
  [VolunteerShiftStatus.IN_PROGRESS]: 'En cours',
  [VolunteerShiftStatus.DONE]: 'Terminé',
  [VolunteerShiftStatus.CANCELLED]: 'Annulé',
  [VolunteerShiftStatus.NOT_DONE]: 'Non réalisé',
};

const REFRESH_OPTIONS = [
  { label: 'Désactivé', value: 0 },
  { label: '30 s', value: 30_000 },
  { label: '1 min', value: 60_000 },
  { label: '5 min', value: 300_000 },
];

const TEAM_SHIFT_STATUSES: ReadonlyArray<{
  key: keyof DashboardShiftsByStatus;
  label: string;
}> = [
  { key: VolunteerShiftStatus.TODO, label: 'À faire' },
  { key: VolunteerShiftStatus.ASSIGNED, label: 'Assigné' },
  { key: VolunteerShiftStatus.IN_PROGRESS, label: 'En cours' },
  { key: VolunteerShiftStatus.DONE, label: 'Terminé' },
  { key: VolunteerShiftStatus.NOT_DONE, label: 'Non réalisé' },
];

/** Aujourd'hui s'il tombe dans la fenêtre préparation → rangement, sinon le premier jour du rassemblement. */
export function defaultJourJDate(today: string, config: EventDateConfig): string {
  const days = buildEventDateOptions(config).map((o) => o.value);
  return days.includes(today) ? today : config.startDate;
}

@Component({
  selector: 'app-jour-j',
  standalone: true,
  imports: [
    ...SHARED_IMPORTS,
    PlaceCardComponent,
    DatePipe,
    NgClass,
    NgTemplateOutlet,
    EventDateSelectorComponent,
    JourJSkeletonComponent,
  ],
  templateUrl: './jour-j.html',
  styleUrl: './jour-j.scss',
})
export class JourJ implements OnInit, OnDestroy {
  private readonly dashApi = inject(OperationalDashboardApiService);
  private readonly missionsApi = inject(VolunteerMissionsApiService);
  private readonly teamsApi = inject(VolunteerTeamsApiService);
  private readonly teamTypesApi = inject(VolunteerTeamTypesApiService);
  private readonly placesApi = inject(PlacesApiService);
  private readonly auth = inject(AuthService);
  private readonly dateProvider = inject(EVENT_DATE_VALUE_PROVIDER);
  private refreshTimer: ReturnType<typeof setInterval> | null = null;

  // ─── Filtres ──────────────────────────────────────────────────────────────
  readonly eventDateConfig = ALLEGRIA_2027_EVENT_DATES;
  readonly selectedDate = signal(
    defaultJourJDate(this.dateProvider.todayIsoDate(), ALLEGRIA_2027_EVENT_DATES),
  );
  /** Renseigné quand « aujourd'hui » est hors événement et qu'on affiche le 1er jour à la place. */
  readonly outsideEventToday = signal<string | null>(
    this.selectedDate() === this.dateProvider.todayIsoDate()
      ? null
      : this.dateProvider.todayIsoDate(),
  );
  readonly selectedTeamId = signal<number | null>(null);
  readonly selectedTypeId = signal<number | null>(null);
  readonly selectedPlaceId = signal<number | null>(null);
  readonly refreshInterval = signal(DEFAULT_REFRESH_MS);
  /** Vue d'ensemble (par défaut) ou détails complets (les cinq onglets historiques). */
  readonly view = signal<View>('overview');
  /** Heure de la dernière mise à jour réussie des compteurs. */
  readonly lastUpdated = signal<Date | null>(null);
  readonly hasActiveFilters = computed(
    () =>
      this.selectedTeamId() !== null ||
      this.selectedTypeId() !== null ||
      this.selectedPlaceId() !== null,
  );
  private currentFilters(): DashboardFilters {
    return {
      volunteerTeamId: this.selectedTeamId(),
      teamTypeId: this.selectedTypeId(),
      placeId: this.selectedPlaceId(),
    };
  }
  readonly activeTab = signal<Tab>('missions');
  /** Lieux dont la carte est dépliée dans l'onglet Lieux (repliée par défaut : tableau de pilotage compact). */
  readonly openPlaces = signal<ReadonlySet<number>>(new Set());
  togglePlace(id: number): void {
    const next = new Set(this.openPlaces());
    if (!next.delete(id)) next.add(id);
    this.openPlaces.set(next);
  }

  // ─── Autorisations ────────────────────────────────────────────────────────
  readonly canWrite = computed(() =>
    this.auth.hasAnyRole(['ADMIN', 'COORDINATOR', 'HEALTH', 'ANIMATOR', 'LOGISTICS']),
  );
  readonly canForce = computed(() => this.auth.hasAnyRole(['ADMIN', 'COORDINATOR']));

  // ─── Données ──────────────────────────────────────────────────────────────
  readonly teams = signal<VolunteerTeam[]>([]);
  readonly teamTypes = signal<VolunteerTeamType[]>([]);
  readonly places = signal<PlaceListItem[]>([]);
  readonly global = signal<DashboardGlobalSummary | null>(null);
  readonly teamsSummary = signal<DashboardTeamSummary[]>([]);
  readonly locations = signal<DashboardLocationRow[]>([]);
  readonly whoResult = signal<DashboardWhoDoesWhatResult | null>(null);
  readonly todoList = signal<DashboardTodoList | null>(null);

  // ─── États de chargement ──────────────────────────────────────────────────
  readonly loadingGlobal = signal(false);
  readonly loadingTeams = signal(false);
  readonly loadingLocations = signal(false);
  readonly loadingWho = signal(false);
  readonly loadingTodo = signal(false);
  readonly exporting = signal(false);
  readonly exportError = signal('');

  // ─── "Qui fait quoi" : filtres locaux ────────────────────────────────────
  readonly whoSearch = signal('');
  readonly whoPage = signal(1);
  private whoSearchTimer: ReturnType<typeof setTimeout> | null = null;

  // ─── Alertes calculées ───────────────────────────────────────────────────
  readonly alerts = computed(() => {
    const g = this.global();
    if (!g) return [];
    const list: { type: 'warning' | 'danger'; message: string }[] = [];
    if (g.understaffedShifts > 0) {
      list.push({ type: 'danger', message: `${g.understaffedShifts} créneau(x) sous-doté(s)` });
    }
    if (g.shiftsWithoutConfirmedAssignment > 0) {
      list.push({
        type: 'warning',
        message: `${g.shiftsWithoutConfirmedAssignment} créneau(x) sans effectif confirmé`,
      });
    }
    if (g.provisionalVolunteers > 0) {
      list.push({
        type: 'warning',
        message: `${g.provisionalVolunteers} bénévole(s) en affectation provisoire`,
      });
    }
    const teamAlerts = this.teamsSummary().flatMap((t) =>
      t.alerts.map((msg) => ({ type: 'warning' as const, message: `[${t.teamCode}] ${msg}` })),
    );
    const locAlerts = this.locations().flatMap((l) =>
      l.alerts.map((msg) => ({ type: 'danger' as const, message: `[${l.location}] ${msg}` })),
    );
    return [...list, ...teamAlerts, ...locAlerts];
  });

  readonly alertCount = computed(() => this.alerts().length);

  // ─── Cycle de vie ─────────────────────────────────────────────────────────

  readonly refreshOptions = REFRESH_OPTIONS;
  readonly shiftStatusLabels = SHIFT_STATUS_LABELS;
  readonly shiftStatusList = Object.values(VolunteerShiftStatus);
  readonly shiftStatus = VolunteerShiftStatus;
  readonly teamShiftStatuses = TEAM_SHIFT_STATUSES;

  ngOnInit(): void {
    this.teamsApi.list().subscribe((t) => this.teams.set(t));
    this.teamTypesApi.list().subscribe({ next: (t) => this.teamTypes.set(t), error: () => undefined });
    this.placesApi.list().subscribe({ next: (p) => this.places.set(p), error: () => undefined });
    this.refreshAll();
    this.setRefreshInterval(this.refreshInterval());
  }

  ngOnDestroy(): void {
    this.clearTimer();
  }

  // ─── Actions publiques ────────────────────────────────────────────────────

  setDate(value: string): void {
    this.selectedDate.set(value);
    this.outsideEventToday.set(null);
    this.refreshAll();
  }

  setTeam(value: string): void {
    this.selectedTeamId.set(value ? Number(value) : null);
    this.whoPage.set(1);
    this.refreshAll();
  }

  setTeamType(value: string): void {
    this.selectedTypeId.set(value ? Number(value) : null);
    this.whoPage.set(1);
    this.refreshAll();
  }

  setPlace(value: string): void {
    this.selectedPlaceId.set(value ? Number(value) : null);
    this.whoPage.set(1);
    this.refreshAll();
  }

  resetFilters(): void {
    this.selectedTeamId.set(null);
    this.selectedTypeId.set(null);
    this.selectedPlaceId.set(null);
    this.whoPage.set(1);
    this.refreshAll();
  }

  setView(view: View): void {
    this.view.set(view);
  }

  /** Équipes filtrées par le type choisi, pour que le menu Équipe reste cohérent. */
  readonly teamsForSelect = computed(() => {
    const typeId = this.selectedTypeId();
    return typeId === null ? this.teams() : this.teams().filter((t) => t.typeId === typeId);
  });

  /** « À traiter maintenant » : sans effectif confirmé d'abord, puis créneaux non commencés. */
  readonly urgentItems = computed(() => {
    const todo = this.todoList();
    if (!todo) return [];
    const noStaff = todo.withoutConfirmedStaff.map((s) => ({
      kind: 'danger' as const,
      tag: 'Sans effectif',
      shift: s,
    }));
    const noStaffIds = new Set(todo.withoutConfirmedStaff.map((s) => s.shiftId));
    const unstarted = todo.unstarted
      .filter((s) => !noStaffIds.has(s.shiftId))
      .map((s) => ({ kind: 'warning' as const, tag: 'À démarrer', shift: s }));
    return [...noStaff, ...unstarted];
  });

  /** Remplissage des équipes : confirmés sur capacité, pour les barres de la vue d'ensemble. */
  teamFillPercent(confirmed: number, capacity: number): number {
    if (!capacity) return 0;
    return Math.min(100, Math.round((confirmed / capacity) * 100));
  }

  teamFillClass(confirmed: number, capacity: number): string {
    if (!capacity) return '';
    if (confirmed >= capacity) return 'fill-ok';
    return confirmed > 0 ? 'fill-warn' : 'fill-bad';
  }

  setTab(tab: Tab): void {
    this.activeTab.set(tab);
  }

  setRefreshInterval(value: number): void {
    this.refreshInterval.set(value);
    this.clearTimer();
    if (value > 0) {
      this.refreshTimer = setInterval(() => this.refreshAll(true), value);
    }
  }

  /** Vrai pendant une actualisation automatique : on garde les données affichées, sans squelette. */
  readonly silentRefresh = signal(false);

  refreshAll(silent = false): void {
    this.silentRefresh.set(silent);
    this.loadGlobal();
    this.loadTeams();
    this.loadLocations();
    this.loadWho();
    this.loadTodo();
    this.loadTimeline();
  }

  // ─── "Qui fait quoi" ──────────────────────────────────────────────────────

  onWhoSearch(value: string): void {
    this.whoSearch.set(value);
    if (this.whoSearchTimer) clearTimeout(this.whoSearchTimer);
    this.whoSearchTimer = setTimeout(() => {
      this.whoPage.set(1);
      this.loadWho();
    }, 400);
  }

  whoPrevPage(): void {
    if (this.whoPage() <= 1) return;
    this.whoPage.update((p) => p - 1);
    this.loadWho();
  }

  whoNextPage(): void {
    const result = this.whoResult();
    if (!result) return;
    const maxPage = Math.ceil(result.total / result.limit);
    if (this.whoPage() >= maxPage) return;
    this.whoPage.update((p) => p + 1);
    this.loadWho();
  }

  // ─── Actions rapides shift ────────────────────────────────────────────────

  changeShiftStatus(missionId: number, shiftId: number, status: VolunteerShiftStatus): void {
    this.missionsApi.changeShiftStatus(missionId, shiftId, { status }).subscribe({
      next: () => this.refreshAll(),
      error: (err) => alert(err?.error?.message ?? 'Impossible de changer le statut.'),
    });
  }

  exportCurrentPlanning(format: 'xlsx' | 'print' | 'pdf' = 'xlsx'): void {
    this.exporting.set(true);
    this.exportError.set('');

    this.dashApi
      .exportOperationalData('global-planning', {
        format,
        date: this.selectedDate(),
        ...this.currentFilters(),
      })
      .pipe(finalize(() => this.exporting.set(false)))
      .subscribe({
        next: (blob) => this.downloadBlob(blob, format),
        error: (err) => {
          this.exportError.set(
            err?.error?.message ??
              'Impossible de générer l’export. Réessayez dans quelques instants.',
          );
        },
      });
  }

  // ─── Utilitaires template ─────────────────────────────────────────────────

  shiftLabel(s: VolunteerShiftStatus): string {
    return SHIFT_STATUS_LABELS[s];
  }

  shiftStatusClass(s: string): string {
    if (s === 'DONE') return 'status-done';
    if (s === 'IN_PROGRESS') return 'status-in-progress';
    if (s === 'ASSIGNED') return 'status-assigned';
    if (s === 'CANCELLED' || s === 'NOT_DONE') return 'status-negative';
    return 'status-todo';
  }

  assignmentStatusLabel(s: string): string {
    const labels: Record<string, string> = {
      PROVISIONAL: 'Provisoire',
      CONFIRMED: 'Confirmée',
      CANCELLED: 'Annulée',
    };
    return labels[s] ?? s;
  }

  assignmentStatusClass(s: string): string {
    if (s === 'CONFIRMED') return 'status-done';
    if (s === 'CANCELLED') return 'status-negative';
    return 'status-warning';
  }

  whoTotalPages(): number {
    const r = this.whoResult();
    if (!r || r.limit === 0) return 1;
    return Math.ceil(r.total / r.limit);
  }

  confirmedCountClass(confirmed: number, capacity: number | null): string {
    if (capacity == null || capacity === 0) return '';
    if (confirmed >= capacity) return 'status-done';
    if (confirmed > 0) return 'status-warning';
    return 'status-negative';
  }

  // ─── Chargements privés ───────────────────────────────────────────────────

  private loadGlobal(): void {
    this.loadingGlobal.set(true);
    this.dashApi
      .getGlobalSummary(this.selectedDate(), this.currentFilters())
      .pipe(finalize(() => this.loadingGlobal.set(false)))
      .subscribe({
        next: (d) => {
          this.global.set(d);
          this.lastUpdated.set(new Date());
          this.markLoaded('global');
        },
        error: () => this.markFailed('global'),
      });
  }

  /** Sections dont le chargement a échoué : affichées (jamais d'onglet vide sans explication). */
  readonly failedParts = signal<ReadonlySet<string>>(new Set());
  readonly partLabels: Record<string, string> = {
    global: 'compteurs',
    teams: 'équipes',
    locations: 'lieux',
    who: 'qui fait quoi',
    todo: 'missions et créneaux',
    timeline: 'chronologie',
  };
  failedLabels(): string {
    return [...this.failedParts()].map((p) => this.partLabels[p] ?? p).join(', ');
  }
  private markFailed(part: string): void {
    this.failedParts.set(new Set(this.failedParts()).add(part));
  }
  private markLoaded(part: string): void {
    const next = new Set(this.failedParts());
    if (next.delete(part)) this.failedParts.set(next);
  }

  private loadTeams(): void {
    this.loadingTeams.set(true);
    this.dashApi
      .getTeamsSummary(this.selectedDate(), this.currentFilters())
      .pipe(finalize(() => this.loadingTeams.set(false)))
      .subscribe({
        next: (d) => {
          this.teamsSummary.set(d);
          this.markLoaded('teams');
        },
        error: () => this.markFailed('teams'),
      });
  }

  private loadLocations(): void {
    this.loadingLocations.set(true);
    this.dashApi
      .getLocationsSummary(this.selectedDate(), this.currentFilters())
      .pipe(finalize(() => this.loadingLocations.set(false)))
      .subscribe({
        next: (d) => {
          this.locations.set(d);
          this.markLoaded('locations');
        },
        error: () => this.markFailed('locations'),
      });
  }

  private loadWho(): void {
    this.loadingWho.set(true);
    this.dashApi
      .getWhoDoesWhat({
        date: this.selectedDate(),
        ...this.currentFilters(),
        q: this.whoSearch() || undefined,
        page: this.whoPage(),
        limit: 20,
      })
      .pipe(finalize(() => this.loadingWho.set(false)))
      .subscribe({
        next: (d) => {
          this.whoResult.set(d);
          this.markLoaded('who');
        },
        error: () => this.markFailed('who'),
      });
  }

  // ─── Chronologie ──────────────────────────────────────────────────────────

  readonly timeline = signal<DashboardTimeline | null>(null);
  readonly loadingTimeline = signal(false);
  readonly selectedTimelineShiftId = signal<number | null>(null);

  private loadTimeline(): void {
    this.loadingTimeline.set(true);
    this.dashApi
      .getTimeline(this.selectedDate(), this.currentFilters())
      .pipe(finalize(() => this.loadingTimeline.set(false)))
      .subscribe({
        next: (d) => {
          this.timeline.set(d);
          this.markLoaded('timeline');
        },
        error: () => this.markFailed('timeline'),
      });
  }

  private hourOf(iso: string): number {
    const d = new Date(iso);
    return d.getHours() + d.getMinutes() / 60;
  }

  /** Plage horaire affichée : de l'heure du premier créneau à celle du dernier, 8 h à 20 h par défaut. */
  readonly timelineRange = computed(() => {
    let start = 8;
    let end = 20;
    for (const place of this.timeline()?.places ?? []) {
      for (const s of place.shifts) {
        start = Math.min(start, Math.floor(this.hourOf(s.startAt)));
        end = Math.max(end, Math.ceil(this.hourOf(s.endAt)) || 24);
      }
    }
    return { start, end: Math.min(24, Math.max(end, start + 4)) };
  });

  readonly timelineHours = computed(() => {
    const { start, end } = this.timelineRange();
    return Array.from({ length: end - start + 1 }, (_, i) => start + i);
  });

  timelinePercent(hour: number): number {
    const { start, end } = this.timelineRange();
    return Math.min(100, Math.max(0, ((hour - start) / (end - start)) * 100));
  }

  timelineBlockStyle(shift: DashboardTimelineShift): { left: string; width: string } {
    const startH = this.hourOf(shift.startAt);
    let endH = this.hourOf(shift.endAt);
    if (endH <= startH) endH = 24;
    const left = this.timelinePercent(startH);
    const width = Math.max(2, this.timelinePercent(endH) - left);
    return { left: `${left}%`, width: `${width}%` };
  }

  /** Couleur d'un créneau : sans effectif confirmé (rouge), partiel (orange), complet (vert), en cours (bleu). */
  timelineBlockClass(shift: DashboardTimelineShift): string {
    if (shift.status === 'IN_PROGRESS') return 'tl-blk--progress';
    if (shift.status === 'DONE') return 'tl-blk--done';
    if (shift.confirmedCount === 0) return 'tl-blk--danger';
    if (shift.capacity !== null && shift.confirmedCount < shift.capacity) return 'tl-blk--warn';
    return 'tl-blk--ok';
  }

  /** Position de l'heure courante, seulement si la date affichée est aujourd'hui et dans la plage. */
  readonly timelineNowPercent = computed<number | null>(() => {
    const now = new Date();
    const today = this.dateProvider.todayIsoDate();
    if (this.selectedDate() !== today) return null;
    const h = now.getHours() + now.getMinutes() / 60;
    const { start, end } = this.timelineRange();
    return h < start || h > end ? null : this.timelinePercent(h);
  });

  readonly selectedTimelineShift = computed(() => {
    const id = this.selectedTimelineShiftId();
    if (id === null) return null;
    for (const place of this.timeline()?.places ?? []) {
      const shift = place.shifts.find((s) => s.shiftId === id);
      if (shift) return { shift, location: place.location };
    }
    return null;
  });

  selectTimelineShift(shiftId: number): void {
    this.selectedTimelineShiftId.update((cur) => (cur === shiftId ? null : shiftId));
  }

  private loadTodo(): void {
    this.loadingTodo.set(true);
    this.dashApi
      .getTodoList(this.selectedDate(), this.currentFilters())
      .pipe(finalize(() => this.loadingTodo.set(false)))
      .subscribe({
        next: (d) => {
          this.todoList.set(d);
          this.markLoaded('todo');
        },
        error: () => this.markFailed('todo'),
      });
  }

  private downloadBlob(blob: Blob, format: 'xlsx' | 'print' | 'pdf'): void {
    const teamPart = this.selectedTeamId() ? `__team-${this.selectedTeamId()}` : '';
    const typePart = this.selectedTypeId() ? `__type-${this.selectedTypeId()}` : '';
    const placePart = this.selectedPlaceId() ? `__lieu-${this.selectedPlaceId()}` : '';
    const name = `planning-global__${this.selectedDate()}${teamPart}${typePart}${placePart}.${format === 'print' ? 'html' : format}`;
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  private clearTimer(): void {
    if (this.refreshTimer !== null) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
  }
}
