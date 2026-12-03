import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../core/auth.service';
import {
  VolunteerMission,
  VolunteerMissionStatus,
  VolunteerShift,
  VolunteerShiftAssignmentStatus,
  VolunteerShiftStatus,
  VolunteerTeam,
} from '../../models/models';
import {
  MySpaceApiService,
  VolunteerMissionsApiService,
  VolunteerShiftAssignmentsApiService,
  VolunteerTeamsApiService,
} from '../../services/api.services';
import { VolunteerMissionsPage } from './volunteer-missions';

const team: VolunteerTeam = {
  id: 1,
  name: 'Accueil',
  code: 'ACCUEIL',
  description: null,
  isActive: true,
  createdAt: '2027-07-01T00:00:00.000Z',
  updatedAt: '2027-07-01T00:00:00.000Z',
};

const shift: VolunteerShift = {
  id: 10,
  missionId: 1,
  startAt: '2027-07-24T08:00:00.000Z',
  endAt: '2027-07-24T12:00:00.000Z',
  location: 'Porte Ouest',
  capacity: 4,
  status: VolunteerShiftStatus.TODO,
  isOptional: false,
  notes: null,
  createdAt: '2027-07-01T00:00:00.000Z',
  updatedAt: '2027-07-01T00:00:00.000Z',
  assignments: [],
  activeAssignmentsCount: 0,
  confirmedAssignmentsCount: 0,
};

const mission: VolunteerMission = {
  id: 1,
  title: 'Accueil bus',
  description: null,
  volunteerTeamId: team.id,
  volunteerTeam: team,
  location: 'Porte Ouest',
  responsibleVolunteerId: null,
  responsibleVolunteer: null,
  status: VolunteerMissionStatus.TODO,
  isOptional: false,
  createdAt: '2027-07-01T00:00:00.000Z',
  updatedAt: '2027-07-01T00:00:00.000Z',
  shifts: [shift],
};

describe('VolunteerMissionsPage', () => {
  it('charge missions et shifts et expose les labels d affectation', async () => {
    await TestBed.configureTestingModule({
      imports: [VolunteerMissionsPage],
      providers: [
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({ mission: String(mission.id) }) } } },
        {
          provide: VolunteerMissionsApiService,
          useValue: {
            listFiltered: vi.fn(() => of([mission])),
            listShifts: vi.fn(() => of([shift])),
            listAllShifts: vi.fn(() => of([])),
            create: vi.fn(),
            update: vi.fn(),
            delete: vi.fn(),
            changeStatus: vi.fn(),
            createShift: vi.fn(),
            updateShift: vi.fn(),
            changeShiftStatus: vi.fn(),
            deleteShift: vi.fn(),
          },
        },
        {
          provide: VolunteerShiftAssignmentsApiService,
          useValue: {
            searchVolunteers: vi.fn(() => of([])),
            create: vi.fn(),
            changeStatus: vi.fn(),
            cancel: vi.fn(),
            listForShift: vi.fn(() => of([])),
            listVolunteerPlanning: vi.fn(() => of([])),
          },
        },
        { provide: VolunteerTeamsApiService, useValue: { list: vi.fn(() => of([team])) } },
        { provide: MySpaceApiService, useValue: { listMyTeamMemberships: vi.fn(() => of([])) } },
        { provide: AuthService, useValue: { hasAnyRole: () => true, currentUser: () => null } },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(VolunteerMissionsPage);
    fixture.componentInstance.ngOnInit();
    await fixture.whenStable();

    expect(fixture.componentInstance.missions()).toEqual([mission]);
    // Lien profond ?mission=ID (depuis la fiche d'un lieu) : la mission s'ouvre.
    expect(fixture.componentInstance.selectedMission()?.id).toBe(mission.id);
    expect(
      fixture.componentInstance.assignmentStatusLabel(VolunteerShiftAssignmentStatus.CONFIRMED),
    ).toBe('Confirmée');
  });
});

describe('VolunteerMissionsPage (sélection d équipes et vues)', () => {
  async function makePageWithMemberships(memberships: { volunteerTeamId: number }[], storedTeams: string | null) {
    localStorage.clear();
    if (storedTeams !== null) localStorage.setItem('missions:teams:anon', storedTeams);
    await TestBed.configureTestingModule({
      imports: [VolunteerMissionsPage],
      providers: [
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}) } } },
        {
          provide: VolunteerMissionsApiService,
          useValue: {
            listFiltered: vi.fn(() => of([mission])),
            listShifts: vi.fn(() => of([shift])),
            listAllShifts: vi.fn(() => of([])),
          },
        },
        { provide: VolunteerShiftAssignmentsApiService, useValue: {} },
        { provide: VolunteerTeamsApiService, useValue: { list: vi.fn(() => of([team])) } },
        {
          provide: MySpaceApiService,
          useValue: { listMyTeamMemberships: vi.fn(() => of(memberships)) },
        },
        { provide: AuthService, useValue: { hasAnyRole: () => true, currentUser: () => null } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(VolunteerMissionsPage);
    fixture.componentInstance.ngOnInit();
    await fixture.whenStable();
    return fixture;
  }

  it('par défaut : « Mes équipes » quand la personne est rattachée', async () => {
    const withMine = await makePageWithMemberships([{ volunteerTeamId: 1 }], null);
    expect(withMine.componentInstance.selectedTeamIds()).toEqual([1]);
  });

  it('par défaut : toutes les équipes quand la personne n\'est rattachée à aucune', async () => {
    const withoutMine = await makePageWithMemberships([], null);
    expect(withoutMine.componentInstance.selectedTeamIds()).toBeNull();
  });

  it('la sélection persistée (localStorage, par personne) est restaurée et filtre la liste', async () => {
    const fixture = await makePageWithMemberships([], '1');
    const page = fixture.componentInstance;
    expect(page.selectedTeamIds()).toEqual([1]);

    const transversal = { ...mission, id: 2, volunteerTeamId: null, volunteerTeam: null };
    const autre = { ...mission, id: 3, volunteerTeamId: 9, volunteerTeam: null };
    page.missions.set([mission, transversal, autre]);
    // Équipe 1 + transversales visibles ; l'équipe 9 est masquée.
    expect(page.visibleMissions().map((m) => m.id)).toEqual([1, 2]);
  });

  it('changer la sélection la persiste ; « toutes » est mémorisé comme tel', async () => {
    const fixture = await makePageWithMemberships([], null);
    const page = fixture.componentInstance;
    page.setSelectedTeams([1]);
    expect(localStorage.getItem('missions:teams:anon')).toBe('1');
    page.setSelectedTeams(null);
    expect(localStorage.getItem('missions:teams:anon')).toBe('all');
  });
});

describe('VolunteerMissionsPage (revue : cas limites et droits)', () => {
  it('« tout décocher » est persisté et restauré comme une sélection vide', async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [VolunteerMissionsPage],
      providers: [
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}) } } },
        {
          provide: VolunteerMissionsApiService,
          useValue: {
            listFiltered: vi.fn(() => of([mission])),
            listShifts: vi.fn(() => of([shift])),
            listAllShifts: vi.fn(() => of([])),
          },
        },
        { provide: VolunteerShiftAssignmentsApiService, useValue: {} },
        { provide: VolunteerTeamsApiService, useValue: { list: vi.fn(() => of([team])) } },
        { provide: MySpaceApiService, useValue: { listMyTeamMemberships: vi.fn(() => of([{ volunteerTeamId: 1 }])) } },
        { provide: AuthService, useValue: { hasAnyRole: () => true, currentUser: () => null } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(VolunteerMissionsPage);
    fixture.componentInstance.ngOnInit();
    await fixture.whenStable();
    const page = fixture.componentInstance;
    // Défaut « Mes équipes », puis l'utilisateur décoche tout : ça tient au rechargement.
    expect(page.selectedTeamIds()).toEqual([1]);
    page.setSelectedTeams([]);
    expect(localStorage.getItem('missions:teams:anon')).toBe('none');
  });

  it('une sélection vide persistée (« none ») est restaurée telle quelle', async () => {
    const fixture = await (async () => {
      localStorage.clear();
      localStorage.setItem('missions:teams:anon', 'none');
      await TestBed.configureTestingModule({
        imports: [VolunteerMissionsPage],
        providers: [
          { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}) } } },
          {
            provide: VolunteerMissionsApiService,
            useValue: {
              listFiltered: vi.fn(() => of([mission])),
              listShifts: vi.fn(() => of([shift])),
              listAllShifts: vi.fn(() => of([])),
            },
          },
          { provide: VolunteerShiftAssignmentsApiService, useValue: {} },
          { provide: VolunteerTeamsApiService, useValue: { list: vi.fn(() => of([team])) } },
          { provide: MySpaceApiService, useValue: { listMyTeamMemberships: vi.fn(() => of([{ volunteerTeamId: 1 }])) } },
          { provide: AuthService, useValue: { hasAnyRole: () => true, currentUser: () => null } },
        ],
      }).compileComponents();
      const f = TestBed.createComponent(VolunteerMissionsPage);
      f.componentInstance.ngOnInit();
      await f.whenStable();
      return f;
    })();
    // Sans la persistance « none », le défaut « Mes équipes » ([1]) reviendrait.
    expect(fixture.componentInstance.selectedTeamIds()).toEqual([]);
  });

  it('sans droits d écriture, le kanban ne tente aucun changement de statut', async () => {
    localStorage.clear();
    const changeShiftStatus = vi.fn(() => of({}));
    await TestBed.configureTestingModule({
      imports: [VolunteerMissionsPage],
      providers: [
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}) } } },
        {
          provide: VolunteerMissionsApiService,
          useValue: {
            listFiltered: vi.fn(() => of([mission])),
            listShifts: vi.fn(() => of([shift])),
            listAllShifts: vi.fn(() => of([])),
            changeShiftStatus,
          },
        },
        { provide: VolunteerShiftAssignmentsApiService, useValue: {} },
        { provide: VolunteerTeamsApiService, useValue: { list: vi.fn(() => of([team])) } },
        { provide: MySpaceApiService, useValue: { listMyTeamMemberships: vi.fn(() => of([])) } },
        { provide: AuthService, useValue: { hasAnyRole: () => false, currentUser: () => null } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(VolunteerMissionsPage);
    fixture.componentInstance.ngOnInit();
    await fixture.whenStable();
    const page = fixture.componentInstance;
    expect(page.canWrite()).toBe(false);
    page.onKanbanStatusChange({ shift, status: VolunteerShiftStatus.IN_PROGRESS });
    expect(changeShiftStatus).not.toHaveBeenCalled();
  });
});

describe('VolunteerMissionsPage (filtres partagés : statut, commission et lieu)', () => {
  const teamAccueil = {
    ...team,
    id: 1,
    typeId: 10,
    type: { id: 10, code: 'ACC', label: 'Accueil', description: null, sortOrder: 0, isActive: true },
  } as VolunteerTeam;
  const teamBar = {
    ...team,
    id: 2,
    name: 'Bar',
    code: 'BAR',
    typeId: 20,
    type: { id: 20, code: 'RESTO', label: 'Restauration', description: null, sortOrder: 1, isActive: true },
  } as VolunteerTeam;

  async function makePage(teams: VolunteerTeam[]) {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [VolunteerMissionsPage],
      providers: [
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}) } } },
        {
          provide: VolunteerMissionsApiService,
          useValue: {
            listFiltered: vi.fn(() => of([])),
            listShifts: vi.fn(() => of([])),
            listAllShifts: vi.fn(() => of([])),
          },
        },
        { provide: VolunteerShiftAssignmentsApiService, useValue: {} },
        { provide: VolunteerTeamsApiService, useValue: { list: vi.fn(() => of(teams)) } },
        { provide: MySpaceApiService, useValue: { listMyTeamMemberships: vi.fn(() => of([])) } },
        { provide: AuthService, useValue: { hasAnyRole: () => true, currentUser: () => null } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(VolunteerMissionsPage);
    fixture.componentInstance.ngOnInit();
    await fixture.whenStable();
    return fixture;
  }

  it('le filtre statut masque les missions du statut désactivé dans la liste', async () => {
    const fixture = await makePage([teamAccueil]);
    const page = fixture.componentInstance;
    const done = { ...mission, id: 2, status: VolunteerMissionStatus.DONE };
    page.missions.set([mission, done]);
    expect(page.visibleMissions().map((m) => m.id)).toEqual([1, 2]);
    page.toggleStatusFilter(VolunteerMissionStatus.TODO);
    expect(page.visibleMissions().map((m) => m.id)).toEqual([2]);
    page.toggleStatusFilter(VolunteerMissionStatus.TODO);
    expect(page.visibleMissions().map((m) => m.id)).toEqual([1, 2]);
  });

  it('le filtre branche masque les missions de la branche, transversales toujours visibles', async () => {
    const fixture = await makePage([teamAccueil, teamBar]);
    const page = fixture.componentInstance;
    expect(page.branchFilters().map((b) => b.label)).toEqual(['Accueil', 'Restauration']);
    const mBar = { ...mission, id: 2, volunteerTeamId: 2, volunteerTeam: teamBar };
    const mTrans = { ...mission, id: 3, volunteerTeamId: null, volunteerTeam: null };
    page.missions.set([mission, mBar, mTrans]);
    page.toggleBranchFilter(20);
    expect(page.visibleMissions().map((m) => m.id)).toEqual([1, 3]);
    page.toggleBranchFilter(20);
    expect(page.visibleMissions().map((m) => m.id)).toEqual([1, 2, 3]);
  });

  it('les filtres partagés s\'appliquent aux créneaux du planning et de « Par statut »', async () => {
    const fixture = await makePage([teamAccueil, teamBar]);
    const page = fixture.componentInstance;
    const shiftAccueil = { ...shift, id: 11, mission };
    const shiftBarAssigne = {
      ...shift,
      id: 12,
      status: VolunteerShiftStatus.ASSIGNED,
      mission: { ...mission, id: 2, volunteerTeamId: 2, volunteerTeam: teamBar },
    };
    const shiftTransFait = {
      ...shift,
      id: 13,
      status: VolunteerShiftStatus.DONE,
      mission: { ...mission, id: 3, volunteerTeamId: null, volunteerTeam: null },
    };
    page.allShifts.set([shiftAccueil, shiftBarAssigne, shiftTransFait]);
    expect(page.planningShifts().map((s) => s.id)).toEqual([11, 12, 13]);
    // « À faire » désactivé : les créneaux à faire et assignés (≈ à faire) disparaissent.
    page.toggleStatusFilter(VolunteerMissionStatus.TODO);
    expect(page.planningShifts().map((s) => s.id)).toEqual([13]);
    page.toggleStatusFilter(VolunteerMissionStatus.TODO);
    // Branche « Restauration » désactivée : le créneau du Bar disparaît, la transversale reste.
    page.toggleBranchFilter(20);
    expect(page.planningShifts().map((s) => s.id)).toEqual([11, 13]);
    expect(page.kanbanShifts().map((s) => s.id)).toEqual([11, 13]);
  });

  it('le filtre lieu limite missions et créneaux aux lieux retenus, sans rechargement', async () => {
    const fixture = await makePage([teamAccueil]);
    const page = fixture.componentInstance;
    const mPorteEst = { ...mission, id: 2, location: 'Porte Est' };
    const mSansLieu = { ...mission, id: 3, location: null };
    page.missions.set([mission, mPorteEst, mSansLieu]);
    const shiftOuest = { ...shift, id: 11, mission, location: 'Porte Ouest' };
    const shiftEst = { ...shift, id: 12, mission: mPorteEst, location: 'Porte Est' };
    page.allShifts.set([shiftOuest, shiftEst]);

    // Choix fixes : les lieux existants, triés.
    expect(page.locationOptions()).toEqual(['Porte Est', 'Porte Ouest']);
    expect(page.visibleMissions().map((m) => m.id)).toEqual([1, 2, 3]);

    page.setLocationFilter(['Porte Ouest']);
    expect(page.visibleMissions().map((m) => m.id)).toEqual([1]);
    expect(page.planningShifts().map((s) => s.id)).toEqual([11]);
    expect(page.kanbanShifts().map((s) => s.id)).toEqual([11]);

    page.setLocationFilter([]);
    expect(page.visibleMissions().map((m) => m.id)).toEqual([1, 2, 3]);
    expect(page.planningShifts().map((s) => s.id)).toEqual([11, 12]);
  });

  it('les puces statut et commission (app-filter-chip) exposent état et couleur de la source partagée', async () => {
    const fixture = await makePage([teamAccueil, teamBar]);
    const page = fixture.componentInstance;
    fixture.detectChanges();

    const statusChips: HTMLElement[] = Array.from(
      fixture.nativeElement.querySelectorAll(
        '.filter-group[aria-label="Filtrer par statut"] app-filter-chip button',
      ),
    );
    expect(statusChips.length).toBe(page.missionStatuses.length);
    const first = statusChips[0];
    expect(first.getAttribute('aria-pressed')).toBe('true');
    // statuts : couleur de la source unique (ton sémantique), pas une teinte automatique
    expect(first.style.getPropertyValue('--chip-color')).toBe(
      'var(--tui-text-secondary, #6b5f70)',
    );

    page.toggleStatusFilter(page.missionStatuses[0]);
    fixture.detectChanges();
    expect(first.getAttribute('aria-pressed')).toBe('false');
    expect(first.classList.contains('off')).toBe(true);

    const branchChips: HTMLElement[] = Array.from(
      fixture.nativeElement.querySelectorAll(
        '.filter-group[aria-label="Filtrer par commission"] app-filter-chip button',
      ),
    );
    expect(branchChips.length).toBe(2);
    expect(branchChips[0].style.getPropertyValue('--chip-color')).toContain('hsl(');
    expect(branchChips[0].getAttribute('aria-pressed')).toBe('true');
  });

  it('la recherche en direct masque dans la liste et « Par statut », pas dans le planning', async () => {
    const fixture = await makePage([teamAccueil, teamBar]);
    const page = fixture.componentInstance;
    const mBar = { ...mission, id: 2, title: 'Bar du village', volunteerTeamId: 2, volunteerTeam: teamBar };
    page.missions.set([mission, mBar]);
    const shiftBar = { ...shift, id: 12, mission: mBar };
    page.allShifts.set([{ ...shift, id: 11, mission }, shiftBar]);

    page.setSearchQuery('bar');
    expect(page.visibleMissions().map((m) => m.id)).toEqual([2]);
    expect(page.kanbanShifts().map((s) => s.id)).toEqual([12]);
    // Le planning reçoit tout : la recherche y estompe au lieu de masquer.
    expect(page.planningShifts().map((s) => s.id)).toEqual([11, 12]);

    page.setSearchQuery('');
    expect(page.visibleMissions().map((m) => m.id)).toEqual([1, 2]);
    expect(page.kanbanShifts().map((s) => s.id)).toEqual([11, 12]);
  });
});
