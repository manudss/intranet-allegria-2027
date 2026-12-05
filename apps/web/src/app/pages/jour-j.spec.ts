import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthService } from '../core/auth.service';
import {
  DashboardGlobalSummary,
  DashboardShiftsByStatus,
  DashboardTimeline,
  DashboardTimelineShift,
  DashboardTodoList,
  DashboardWhoDoesWhatResult,
  VolunteerTeam,
} from '../models/models';
import {
  OperationalDashboardApiService,
  VolunteerMissionsApiService,
  VolunteerTeamsApiService,
  VolunteerTeamTypesApiService,
} from '../services/api.services';
import { PlacesApiService } from '../features/places/places.api';
import { JourJ, defaultJourJDate } from './jour-j';
import { ALLEGRIA_2027_EVENT_DATES } from '../shared/event-date-selector/event-date.config';

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const emptyByStatus = (): DashboardShiftsByStatus => ({
  TODO: 0,
  ASSIGNED: 0,
  IN_PROGRESS: 0,
  DONE: 0,
  CANCELLED: 0,
  NOT_DONE: 0,
});

const globalSummary: DashboardGlobalSummary = {
  date: '2027-10-30',
  missionCount: 5,
  shiftCount: 12,
  shiftsByStatus: { ...emptyByStatus(), TODO: 3, IN_PROGRESS: 2, DONE: 7 },
  shiftsWithoutConfirmedAssignment: 4,
  understaffedShifts: 2,
  assignedVolunteers: 15,
  provisionalVolunteers: 3,
};

const emptyTodo: DashboardTodoList = {
  mandatoryIncomplete: [],
  unstarted: [],
  withoutConfirmedStaff: [],
  optionalIncomplete: [],
};

const emptyWho: DashboardWhoDoesWhatResult = {
  items: [],
  total: 0,
  limit: 20,
  offset: 0,
};

const team: VolunteerTeam = {
  id: 1,
  name: 'Logistique',
  code: 'LOG',
  description: null,
  isActive: true,
};

const emptyTimeline: DashboardTimeline = { date: '2027-10-31', places: [] };

function tlShift(
  shiftId: number,
  start: string,
  end: string,
  confirmedCount: number,
  status = 'TODO',
): DashboardTimelineShift {
  return {
    shiftId,
    missionId: 1,
    missionTitle: 'Accueil',
    teamName: 'Accueil',
    startAt: `2027-10-31T${start}:00`,
    endAt: `2027-10-31T${end}:00`,
    status,
    capacity: 4,
    activeCount: 4,
    confirmedCount,
  };
}

function makeDashApiMock(overrides?: object) {
  return {
    getGlobalSummary: vi.fn(() => of(globalSummary)),
    getTeamsSummary: vi.fn(() => of([])),
    getLocationsSummary: vi.fn(() => of([])),
    getWhoDoesWhat: vi.fn(() => of(emptyWho)),
    getTodoList: vi.fn(() => of(emptyTodo)),
    getTimeline: vi.fn(() => of(emptyTimeline)),
    ...overrides,
  };
}

async function setup(dashOverrides?: object, authHasRole = true) {
  const dashApiMock = makeDashApiMock(dashOverrides);
  await TestBed.configureTestingModule({
    imports: [JourJ],
    providers: [
      provideZonelessChangeDetection(),
      { provide: OperationalDashboardApiService, useValue: dashApiMock },
      {
        provide: VolunteerMissionsApiService,
        useValue: { changeShiftStatus: vi.fn(() => of({})) },
      },
      { provide: VolunteerTeamsApiService, useValue: { list: vi.fn(() => of([team])) } },
      {
        provide: VolunteerTeamTypesApiService,
        useValue: { list: vi.fn(() => of([{ id: 7, code: 'LOG', label: 'Logistique' }])) },
      },
      {
        provide: PlacesApiService,
        useValue: { list: vi.fn(() => of([{ id: 3, name: 'Hall principal (exemple)' }])) },
      },
      {
        provide: AuthService,
        useValue: { hasAnyRole: (roles: string[]) => authHasRole && roles.includes('ADMIN') },
      },
    ],
  }).compileComponents();

  const fixture = TestBed.createComponent(JourJ);
  fixture.componentInstance.ngOnInit();
  await fixture.whenStable();
  fixture.detectChanges();

  return { fixture, dashApiMock, component: fixture.componentInstance };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('JourJ', () => {
  it('charge les données globales au démarrage', async () => {
    const { component, dashApiMock } = await setup();
    expect(dashApiMock.getGlobalSummary).toHaveBeenCalled();
    expect(component.global()?.missionCount).toBe(5);
    expect(component.global()?.shiftCount).toBe(12);
  });

  it("signale à l'écran le repli sur le 1er jour quand aujourd'hui est hors événement, puis l'efface au choix d'une date", async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 30, 12));
    const { fixture, component } = await setup();
    vi.useRealTimers();
    const today = component.outsideEventToday();
    expect(today).not.toBeNull();
    expect(component.selectedDate()).toBe(ALLEGRIA_2027_EVENT_DATES.startDate);
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector('[data-testid="outside-event-notice"]'),
    ).not.toBeNull();
    component.setDate('2027-11-01');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-testid="outside-event-notice"]')).toBeNull();
  });

  it("onglet Lieux : 'Voir le lieu' seulement si le groupe est rattaché sans ambiguïté, carte repliée par défaut", async () => {
    const rows = [
      {
        location: 'Gymnase (exemple)',
        placeId: 7,
        shiftsInProgress: 0,
        shiftsUpcoming: 1,
        assignedVolunteers: 2,
        alerts: [],
      },
      {
        location: 'Cour (exemple)',
        placeId: null,
        shiftsInProgress: 0,
        shiftsUpcoming: 1,
        assignedVolunteers: 1,
        alerts: [],
      },
    ];
    const { fixture, component } = await setup({ getLocationsSummary: vi.fn(() => of(rows)) });
    component.setView('details');
    component.setTab('locations');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('.link-btn').length).toBe(1);
    expect(el.querySelector('app-place-card')).toBeNull();
    component.togglePlace(7);
    expect(component.openPlaces().has(7)).toBe(true);
    component.togglePlace(7);
    expect(component.openPlaces().has(7)).toBe(false);
  });

  it("échec de chargement (todo/équipes) : message visible + Réessayer, jamais un onglet vide muet ; le succès l'efface", async () => {
    let fail = true;
    const { fixture, component, dashApiMock } = await setup({
      getTodoList: vi.fn(() => (fail ? throwError(() => new Error('500')) : of(emptyTodo))),
      getTeamsSummary: vi.fn(() => (fail ? throwError(() => new Error('500')) : of([]))),
    });
    const el = fixture.nativeElement as HTMLElement;
    expect(component.failedParts().has('todo')).toBe(true);
    expect(el.querySelector('.load-error')?.textContent).toContain('missions et créneaux');
    expect(el.querySelector('.load-error')?.textContent).toContain('équipes');
    fail = false;
    (el.querySelector('.load-error button') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(dashApiMock.getTodoList.mock.calls.length).toBeGreaterThan(1);
    expect(component.failedParts().size).toBe(0);
    expect(el.querySelector('.load-error')).toBeNull();
  });

  it('affiche le titre de la page', async () => {
    const { fixture } = await setup();
    expect(fixture.nativeElement.textContent).toContain('Tableau de bord Jour J');
  });

  it('charge la liste des équipes disponibles', async () => {
    const { component } = await setup();
    expect(component.teams()).toHaveLength(1);
    expect(component.teams()[0].code).toBe('LOG');
  });

  it("démarre avec l'onglet missions actif", async () => {
    const { component } = await setup();
    expect(component.activeTab()).toBe('missions');
  });

  it("change d'onglet correctement", async () => {
    const { component } = await setup();
    component.setTab('teams');
    expect(component.activeTab()).toBe('teams');
    component.setTab('alerts');
    expect(component.activeTab()).toBe('alerts');
  });

  it('calcule les alertes depuis les données globales', async () => {
    const { component } = await setup();
    const msgs = component.alerts().map((a) => a.message);
    expect(msgs.some((m) => m.includes('sous-doté'))).toBe(true);
    expect(msgs.some((m) => m.includes('sans effectif confirmé'))).toBe(true);
    expect(msgs.some((m) => m.includes('provisoire'))).toBe(true);
  });

  it("alertCount() reflète le nombre d'alertes calculées", async () => {
    const { component } = await setup();
    expect(component.alertCount()).toBeGreaterThan(0);
  });

  it('rafraîchit toutes les données à la date choisie', async () => {
    const { component, dashApiMock } = await setup();
    const callsBefore = dashApiMock.getGlobalSummary.mock.calls.length;
    component.setDate('2027-10-31');
    expect(dashApiMock.getGlobalSummary.mock.calls.length).toBeGreaterThan(callsBefore);
  });

  it('filtre par équipe quand setTeam() est appelé', async () => {
    const { component, dashApiMock } = await setup();
    component.setTeam('1');
    expect(component.selectedTeamId()).toBe(1);
    expect(dashApiMock.getGlobalSummary).toHaveBeenCalled();
  });

  it('réinitialise le teamId quand la sélection est vidée', async () => {
    const { component } = await setup();
    component.setTeam('2');
    component.setTeam('');
    expect(component.selectedTeamId()).toBeNull();
  });

  it('la pagination "Qui fait quoi" avance correctement', async () => {
    const { component } = await setup({
      getWhoDoesWhat: vi.fn(() =>
        of({
          items: [{ volunteerId: 1, firstName: 'Alice', lastName: 'M', shifts: [] }],
          total: 40,
          limit: 20,
          offset: 0,
        } satisfies DashboardWhoDoesWhatResult),
      ),
    });
    component.whoNextPage();
    expect(component.whoPage()).toBe(2);
  });

  it('ne passe pas à la page précédente depuis la première page', async () => {
    const { component } = await setup();
    component.whoPrevPage();
    expect(component.whoPage()).toBe(1);
  });

  it('shiftStatusClass retourne la bonne classe CSS', async () => {
    const { component } = await setup();
    expect(component.shiftStatusClass('DONE')).toBe('status-done');
    expect(component.shiftStatusClass('IN_PROGRESS')).toBe('status-in-progress');
    expect(component.shiftStatusClass('CANCELLED')).toBe('status-negative');
    expect(component.shiftStatusClass('TODO')).toBe('status-todo');
  });

  it('assignmentStatusLabel retourne le bon libellé', async () => {
    const { component } = await setup();
    expect(component.assignmentStatusLabel('CONFIRMED')).toBe('Confirmée');
    expect(component.assignmentStatusLabel('PROVISIONAL')).toBe('Provisoire');
    expect(component.assignmentStatusLabel('CANCELLED')).toBe('Annulée');
  });

  it("confirmedCountClass signale le manque d'effectif", async () => {
    const { component } = await setup();
    expect(component.confirmedCountClass(0, 4)).toBe('status-negative');
    expect(component.confirmedCountClass(2, 4)).toBe('status-warning');
    expect(component.confirmedCountClass(4, 4)).toBe('status-done');
    expect(component.confirmedCountClass(2, null)).toBe('');
  });

  it('canWrite() retourne true pour ADMIN', async () => {
    const { component } = await setup();
    expect(component.canWrite()).toBe(true);
  });

  it('canWrite() retourne false pour VIEWER', async () => {
    TestBed.resetTestingModule();
    const { component } = await setup(undefined, false);
    expect(component.canWrite()).toBe(false);
  });

  it("setRefreshInterval configure l'intervalle et le nettoie", async () => {
    const { component } = await setup();
    component.setRefreshInterval(30_000);
    expect(component.refreshInterval()).toBe(30_000);
    component.setRefreshInterval(0);
    expect(component.refreshInterval()).toBe(0);
    component.ngOnDestroy();
  });

  it('whoTotalPages() calcule correctement le nombre de pages', async () => {
    const { component } = await setup({
      getWhoDoesWhat: vi.fn(() =>
        of({ items: [], total: 45, limit: 20, offset: 0 } satisfies DashboardWhoDoesWhatResult),
      ),
    });
    // déclenchement de loadWho via l'onglet
    component.setTab('who');
    expect(component.whoTotalPages()).toBe(3);
  });
});

describe('JourJ, vue d\'ensemble et filtres', () => {
  const shift = (id: number, confirmed: number) => ({
    shiftId: id,
    missionId: 100 + id,
    missionTitle: `Mission ${id} (exemple)`,
    startAt: '2027-10-31T10:00:00.000Z',
    endAt: '2027-10-31T12:00:00.000Z',
    location: 'Hall (exemple)',
    capacity: 4,
    activeCount: confirmed,
    confirmedCount: confirmed,
  });

  it('affiche la vue d\'ensemble par défaut, avec le sélecteur de jours et les trois filtres', async () => {
    const { fixture, component } = await setup();
    expect(component.view()).toBe('overview');
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="overview"]')).not.toBeNull();
    expect(el.querySelector('app-event-date-selector')).not.toBeNull();
    expect(el.querySelector('[data-testid="filter-type"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="filter-team"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="filter-place"]')).not.toBeNull();
    expect(el.querySelector('.tab-bar')).toBeNull();
  });

  it("garde les cinq onglets dans « Détails complets »", async () => {
    const { fixture, component } = await setup();
    component.setView('details');
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('.tab-bar [role="tab"]').length).toBe(5);
    expect(el.querySelector('.summary-cards')).not.toBeNull();
    expect(el.querySelector('[data-testid="overview"]')).toBeNull();
  });

  it("ne propose aucun pointage de présence", async () => {
    const { fixture } = await setup();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).not.toContain('pas encore arrivé');
    expect(text).not.toContain('Qui est là');
  });

  it('envoie type, équipe et lieu à toutes les requêtes du tableau de bord', async () => {
    const { component, dashApiMock } = await setup();
    component.setTeamType('7');
    component.setTeam('1');
    component.setPlace('3');
    expect(component.selectedTypeId()).toBe(7);
    expect(component.selectedPlaceId()).toBe(3);
    const expected = { volunteerTeamId: 1, teamTypeId: 7, placeId: 3 };
    const last = (mock: { mock: { calls: unknown[][] } }) => mock.mock.calls.at(-1)?.[1];
    const last0 = (mock: { mock: { calls: unknown[][] } }) => mock.mock.calls.at(-1)?.[0];
    expect(last(dashApiMock.getGlobalSummary)).toEqual(expected);
    expect(last(dashApiMock.getTeamsSummary)).toEqual(expected);
    expect(last(dashApiMock.getLocationsSummary)).toEqual(expected);
    expect(last(dashApiMock.getTodoList)).toEqual(expected);
    expect(last0(dashApiMock.getWhoDoesWhat)).toMatchObject(expected);
  });

  it('réinitialise les trois filtres sans toucher au jour', async () => {
    const { component } = await setup();
    const day = component.selectedDate();
    component.setTeamType('7');
    component.setPlace('3');
    expect(component.hasActiveFilters()).toBe(true);
    component.resetFilters();
    expect(component.hasActiveFilters()).toBe(false);
    expect(component.selectedDate()).toBe(day);
  });

  it("limite le menu Équipe au type choisi", async () => {
    const { component } = await setup();
    expect(component.teamsForSelect()).toHaveLength(1);
    component.setTeamType('999');
    expect(component.teamsForSelect()).toHaveLength(0);
  });

  it('classe « À traiter maintenant » : sans effectif confirmé d\'abord, sans doublon', async () => {
    const { component } = await setup({
      getTodoList: vi.fn(() =>
        of({
          ...emptyTodo,
          withoutConfirmedStaff: [shift(1, 0)],
          unstarted: [shift(2, 2), shift(1, 0)],
        } satisfies DashboardTodoList),
      ),
    });
    const items = component.urgentItems();
    expect(items.map((i) => i.shift.shiftId)).toEqual([1, 2]);
    expect(items.map((i) => i.kind)).toEqual(['danger', 'warning']);
  });

  it('démarre un créneau depuis la vue d\'ensemble (rôles autorisés seulement)', async () => {
    const { fixture } = await setup({
      getTodoList: vi.fn(() =>
        of({ ...emptyTodo, withoutConfirmedStaff: [shift(1, 0)] } satisfies DashboardTodoList),
      ),
    });
    const urgent = (fixture.nativeElement as HTMLElement).querySelector('[data-testid="urgent"]');
    expect(urgent?.textContent).toContain('Sans effectif');
    expect(urgent?.textContent).toContain('Démarrer');
  });

  it('masque Démarrer pour un rôle en lecture seule', async () => {
    TestBed.resetTestingModule();
    const { fixture } = await setup(
      {
        getTodoList: vi.fn(() =>
          of({ ...emptyTodo, withoutConfirmedStaff: [shift(1, 0)] } satisfies DashboardTodoList),
        ),
      },
      false,
    );
    const urgent = (fixture.nativeElement as HTMLElement).querySelector('[data-testid="urgent"]');
    expect(urgent?.textContent).not.toContain('Démarrer');
  });

  it("actualise toutes les minutes par défaut, sans squelette ni perte des données", async () => {
    const { component } = await setup();
    expect(component.refreshInterval()).toBe(60_000);
    component.refreshAll(true);
    expect(component.silentRefresh()).toBe(true);
    expect(component.global()).not.toBeNull();
    component.refreshAll();
    expect(component.silentRefresh()).toBe(false);
    component.ngOnDestroy();
  });

  it("affiche l'heure de la dernière mise à jour", async () => {
    const { fixture, component } = await setup();
    expect(component.lastUpdated()).not.toBeNull();
    expect((fixture.nativeElement as HTMLElement).querySelector('[data-testid="updated-at"]')).not.toBeNull();
  });

  it('calcule le remplissage des équipes', async () => {
    const { component } = await setup();
    expect(component.teamFillPercent(2, 4)).toBe(50);
    expect(component.teamFillPercent(9, 4)).toBe(100);
    expect(component.teamFillPercent(1, 0)).toBe(0);
    expect(component.teamFillClass(0, 4)).toBe('fill-bad');
    expect(component.teamFillClass(2, 4)).toBe('fill-warn');
    expect(component.teamFillClass(4, 4)).toBe('fill-ok');
  });
});

describe('JourJ, chronologie', () => {
  const timeline: DashboardTimeline = {
    date: '2027-10-31',
    places: [
      {
        location: 'Hall (exemple)',
        shifts: [tlShift(1, '09:00', '11:00', 0), tlShift(2, '11:00', '13:00', 2)],
      },
    ],
  };

  it('charge la chronologie avec les filtres de la page', async () => {
    const { component, dashApiMock } = await setup({ getTimeline: vi.fn(() => of(timeline)) });
    component.setTeamType('7');
    expect(dashApiMock.getTimeline).toHaveBeenCalled();
    expect(component.timeline()?.places).toHaveLength(1);
  });

  it('colore les créneaux selon l\'effectif confirmé', async () => {
    const { component } = await setup();
    expect(component.timelineBlockClass(tlShift(1, '09:00', '11:00', 0))).toBe('tl-blk--danger');
    expect(component.timelineBlockClass(tlShift(1, '09:00', '11:00', 2))).toBe('tl-blk--warn');
    expect(component.timelineBlockClass(tlShift(1, '09:00', '11:00', 4))).toBe('tl-blk--ok');
    expect(component.timelineBlockClass(tlShift(1, '09:00', '11:00', 4, 'IN_PROGRESS'))).toBe(
      'tl-blk--progress',
    );
  });

  it('place les blocs dans la plage horaire (8 h à 20 h par défaut)', async () => {
    const { component } = await setup({ getTimeline: vi.fn(() => of(timeline)) });
    expect(component.timelineHours()[0]).toBe(8);
    expect(component.timelineHours().at(-1)).toBe(20);
    const style = component.timelineBlockStyle(tlShift(1, '14:00', '17:00', 0));
    expect(parseFloat(style.left)).toBeCloseTo(50, 1);
    expect(parseFloat(style.width)).toBeCloseTo(25, 1);
  });

  it('élargit la plage si un créneau commence avant 8 h', async () => {
    const early: DashboardTimeline = {
      date: '2027-10-31',
      places: [{ location: 'Parvis (exemple)', shifts: [tlShift(1, '06:30', '09:00', 1)] }],
    };
    const { component } = await setup({ getTimeline: vi.fn(() => of(early)) });
    expect(component.timelineHours()[0]).toBe(6);
  });

  it('affiche les lieux, sélectionne un créneau puis le désélectionne', async () => {
    const { fixture, component } = await setup({ getTimeline: vi.fn(() => of(timeline)) });
    component.setView('timeline');
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelectorAll('.tl-blk').length).toBe(2);
    component.selectTimelineShift(1);
    fixture.detectChanges();
    expect(root.querySelector('[data-testid="timeline-detail"]')).not.toBeNull();
    component.selectTimelineShift(1);
    fixture.detectChanges();
    expect(root.querySelector('[data-testid="timeline-detail"]')).toBeNull();
  });

  it('indique quand il n\'y a aucun créneau', async () => {
    const { fixture, component } = await setup();
    component.setView('timeline');
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[data-testid="timeline-empty"]')).not.toBeNull();
  });

  it('signale l\'échec de chargement de la chronologie', async () => {
    const { component } = await setup({
      getTimeline: vi.fn(() => throwError(() => new Error('500'))),
    });
    expect(component.failedLabels()).toContain('chronologie');
  });
});

describe('defaultJourJDate', () => {
  it("garde aujourd'hui dans la fenêtre préparation → rangement, sinon le 1er jour", () => {
    expect(defaultJourJDate('2027-11-01', ALLEGRIA_2027_EVENT_DATES)).toBe('2027-11-01');
    expect(defaultJourJDate('2027-10-29', ALLEGRIA_2027_EVENT_DATES)).toBe('2027-10-29');
    expect(defaultJourJDate('2027-11-05', ALLEGRIA_2027_EVENT_DATES)).toBe('2027-11-05');
    expect(defaultJourJDate('2026-11-30', ALLEGRIA_2027_EVENT_DATES)).toBe('2027-10-31');
    expect(defaultJourJDate('2027-11-06', ALLEGRIA_2027_EVENT_DATES)).toBe('2027-10-31');
  });
});
