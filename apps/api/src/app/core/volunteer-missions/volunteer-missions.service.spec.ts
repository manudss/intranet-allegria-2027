import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { VolunteerMissionStatus, VolunteerShiftStatus } from '../entities';
import { VolunteerMissionsService } from './volunteer-missions.service';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeMockShiftRepo(shiftStatus: VolunteerShiftStatus, shiftId = 10, missionId = 1) {
  return {
    create: vi.fn((payload) => payload),
    save: vi.fn(),
    remove: vi.fn(),
    find: vi.fn(),
    findOne: vi.fn().mockResolvedValue({
      id: shiftId,
      missionId,
      status: shiftStatus,
      mission: { id: missionId, volunteerTeamId: null, responsibleVolunteerId: null },
      assignments: [],
    }),
  };
}

function makeMockMissionRepo(missionStatus = VolunteerMissionStatus.TODO) {
  return {
    create: vi.fn(),
    save: vi.fn(),
    remove: vi.fn(),
    find: vi.fn(),
    createQueryBuilder: vi.fn(),
    findOne: vi.fn().mockResolvedValue({
      id: 1,
      title: 'Mission test',
      status: missionStatus,
      isOptional: false,
      volunteerTeamId: null,
      responsibleVolunteerId: null,
      shifts: [],
    }),
  };
}

/**
 * Construit le service avec 7 repositories mockés :
 * missionsRepository, shiftsRepository, teamsRepository,
 * volunteersRepository, membershipsRepository,
 * missionStatusLogsRepository, shiftStatusLogsRepository
 */
function makeService(
  overrides: {
    shiftRepo?: ReturnType<typeof makeMockShiftRepo>;
    missionRepo?: ReturnType<typeof makeMockMissionRepo>;
    shiftLogSave?: ReturnType<typeof vi.fn>;
    missionLogSave?: ReturnType<typeof vi.fn>;
  } = {},
) {
  const shiftRepo = overrides.shiftRepo ?? makeMockShiftRepo(VolunteerShiftStatus.TODO);
  const missionRepo = overrides.missionRepo ?? makeMockMissionRepo();

  return new VolunteerMissionsService(
    missionRepo as never,
    shiftRepo as never,
    { findOneBy: vi.fn() } as never,
    { findOneBy: vi.fn(), findOne: vi.fn().mockResolvedValue(null) } as never,
    { find: vi.fn().mockResolvedValue([]) } as never,
    { save: overrides.missionLogSave ?? vi.fn().mockResolvedValue({}) } as never,
    { save: overrides.shiftLogSave ?? vi.fn().mockResolvedValue({}) } as never,
  );
}

const ADMIN = { id: 1, email: 'admin@test.fr', roles: ['ADMIN'] };
const COORDINATOR = { id: 2, email: 'coord@test.fr', roles: ['COORDINATOR'] };
const VOLUNTEER_WRITER = { id: 3, email: 'vol@test.fr', roles: ['VOLUNTEERS'] };

// ─── createShift ──────────────────────────────────────────────────────────────

describe('createShift', () => {
  it('refuse un shift dont endAt <= startAt', async () => {
    const service = makeService();
    vi.spyOn(service, 'findOne').mockResolvedValue({
      id: 1,
      volunteerTeamId: null,
      responsibleVolunteerId: null,
      status: VolunteerMissionStatus.TODO,
    } as never);

    await expect(
      service.createShift(ADMIN, 1, {
        startAt: '2027-07-24T12:00:00.000Z',
        endAt: '2027-07-24T10:00:00.000Z',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuse une capacité non positive', async () => {
    const service = makeService();
    vi.spyOn(service, 'findOne').mockResolvedValue({
      id: 1,
      volunteerTeamId: null,
      responsibleVolunteerId: null,
      status: VolunteerMissionStatus.TODO,
    } as never);

    await expect(
      service.createShift(ADMIN, 1, {
        startAt: '2027-07-24T08:00:00.000Z',
        endAt: '2027-07-24T10:00:00.000Z',
        capacity: 0,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

// ─── Transitions de statut de shift — valides ─────────────────────────────────

describe('changeShiftStatus — transitions valides', () => {
  async function expectTransitionAllowed(
    from: VolunteerShiftStatus,
    to: VolunteerShiftStatus,
    actor = ADMIN,
  ) {
    const shiftRepo = makeMockShiftRepo(from);
    const missionRepo = makeMockMissionRepo();
    const shiftLogSave = vi.fn().mockResolvedValue({});
    const service = makeService({ shiftRepo, missionRepo, shiftLogSave });

    vi.spyOn(service, 'findOne').mockResolvedValue({
      id: 1,
      volunteerTeamId: null,
      responsibleVolunteerId: null,
      status: VolunteerMissionStatus.IN_PROGRESS,
    } as never);

    await service.changeShiftStatus(actor, 1, 10, { status: to });

    expect(shiftRepo.save).toHaveBeenCalled();
    expect(shiftLogSave).toHaveBeenCalledWith(
      expect.objectContaining({ fromStatus: from, toStatus: to }),
    );
  }

  it('TODO → ASSIGNED', () =>
    expectTransitionAllowed(VolunteerShiftStatus.TODO, VolunteerShiftStatus.ASSIGNED));
  it('TODO → IN_PROGRESS', () =>
    expectTransitionAllowed(VolunteerShiftStatus.TODO, VolunteerShiftStatus.IN_PROGRESS));
  it('TODO → DONE', () =>
    expectTransitionAllowed(VolunteerShiftStatus.TODO, VolunteerShiftStatus.DONE));
  it('TODO → NOT_DONE', () =>
    expectTransitionAllowed(VolunteerShiftStatus.TODO, VolunteerShiftStatus.NOT_DONE));
  it('TODO → CANCELLED', () =>
    expectTransitionAllowed(VolunteerShiftStatus.TODO, VolunteerShiftStatus.CANCELLED));
  it('ASSIGNED → IN_PROGRESS', () =>
    expectTransitionAllowed(VolunteerShiftStatus.ASSIGNED, VolunteerShiftStatus.IN_PROGRESS));
  it('ASSIGNED → DONE', () =>
    expectTransitionAllowed(VolunteerShiftStatus.ASSIGNED, VolunteerShiftStatus.DONE));
  it('ASSIGNED → NOT_DONE', () =>
    expectTransitionAllowed(VolunteerShiftStatus.ASSIGNED, VolunteerShiftStatus.NOT_DONE));
  it('ASSIGNED → CANCELLED', () =>
    expectTransitionAllowed(VolunteerShiftStatus.ASSIGNED, VolunteerShiftStatus.CANCELLED));
  it('IN_PROGRESS → DONE', () =>
    expectTransitionAllowed(VolunteerShiftStatus.IN_PROGRESS, VolunteerShiftStatus.DONE));
  it('IN_PROGRESS → NOT_DONE', () =>
    expectTransitionAllowed(VolunteerShiftStatus.IN_PROGRESS, VolunteerShiftStatus.NOT_DONE));
  it('IN_PROGRESS → CANCELLED', () =>
    expectTransitionAllowed(VolunteerShiftStatus.IN_PROGRESS, VolunteerShiftStatus.CANCELLED));
  it('DONE → NOT_DONE (ADMIN)', () =>
    expectTransitionAllowed(VolunteerShiftStatus.DONE, VolunteerShiftStatus.NOT_DONE, ADMIN));
  it('DONE → NOT_DONE (COORDINATOR)', () =>
    expectTransitionAllowed(VolunteerShiftStatus.DONE, VolunteerShiftStatus.NOT_DONE, COORDINATOR));
});

// ─── Transitions de statut de shift — invalides ───────────────────────────────

describe('changeShiftStatus — transitions invalides', () => {
  async function expectTransitionRejected(
    from: VolunteerShiftStatus,
    to: VolunteerShiftStatus,
    actor = ADMIN,
    expectedError: new (...args: any[]) => Error = BadRequestException,
  ) {
    const shiftRepo = makeMockShiftRepo(from);
    const service = makeService({ shiftRepo });

    vi.spyOn(service, 'findOne').mockResolvedValue({
      id: 1,
      volunteerTeamId: null,
      responsibleVolunteerId: null,
      status: VolunteerMissionStatus.TODO,
    } as never);

    await expect(service.changeShiftStatus(actor, 1, 10, { status: to })).rejects.toBeInstanceOf(
      expectedError,
    );
  }

  it('DONE → IN_PROGRESS est invalide', () =>
    expectTransitionRejected(VolunteerShiftStatus.DONE, VolunteerShiftStatus.IN_PROGRESS));

  it('DONE → ASSIGNED est invalide', () =>
    expectTransitionRejected(VolunteerShiftStatus.DONE, VolunteerShiftStatus.ASSIGNED));

  it('DONE → TODO est invalide', () =>
    expectTransitionRejected(VolunteerShiftStatus.DONE, VolunteerShiftStatus.TODO));

  it('DONE → CANCELLED est invalide', () =>
    expectTransitionRejected(VolunteerShiftStatus.DONE, VolunteerShiftStatus.CANCELLED));

  it('CANCELLED → TODO est invalide', () =>
    expectTransitionRejected(VolunteerShiftStatus.CANCELLED, VolunteerShiftStatus.TODO));

  it('CANCELLED → IN_PROGRESS est invalide', () =>
    expectTransitionRejected(VolunteerShiftStatus.CANCELLED, VolunteerShiftStatus.IN_PROGRESS));

  it('NOT_DONE → DONE est invalide', () =>
    expectTransitionRejected(VolunteerShiftStatus.NOT_DONE, VolunteerShiftStatus.DONE));

  it('NOT_DONE → TODO est invalide', () =>
    expectTransitionRejected(VolunteerShiftStatus.NOT_DONE, VolunteerShiftStatus.TODO));

  it('DONE → NOT_DONE est refusé pour un rôle non-ADMIN/COORDINATOR', () =>
    expectTransitionRejected(
      VolunteerShiftStatus.DONE,
      VolunteerShiftStatus.NOT_DONE,
      VOLUNTEER_WRITER,
      ForbiddenException,
    ));
});

// ─── Journalisation des transitions de shift ─────────────────────────────────

describe('changeShiftStatus — journalisation', () => {
  it("enregistre un log avec reason lors d'une transition valide", async () => {
    const shiftLogSave = vi.fn().mockResolvedValue({});
    const shiftRepo = makeMockShiftRepo(VolunteerShiftStatus.TODO);
    const service = makeService({ shiftRepo, shiftLogSave });

    vi.spyOn(service, 'findOne').mockResolvedValue({
      id: 1,
      volunteerTeamId: null,
      responsibleVolunteerId: null,
      status: VolunteerMissionStatus.TODO,
    } as never);

    await service.changeShiftStatus(ADMIN, 1, 10, {
      status: VolunteerShiftStatus.IN_PROGRESS,
      reason: 'Début de service',
    });

    expect(shiftLogSave).toHaveBeenCalledWith(
      expect.objectContaining({
        shiftId: 10,
        fromStatus: VolunteerShiftStatus.TODO,
        toStatus: VolunteerShiftStatus.IN_PROGRESS,
        changedByUserId: ADMIN.id,
        reason: 'Début de service',
      }),
    );
  });
});

// ─── Transitions de statut de mission — valides ───────────────────────────────

describe('changeStatus (mission) — transitions valides', () => {
  async function expectMissionTransitionAllowed(
    from: VolunteerMissionStatus,
    to: VolunteerMissionStatus,
    actor = ADMIN,
  ) {
    const missionRepo = makeMockMissionRepo(from);
    const missionLogSave = vi.fn().mockResolvedValue({});
    const service = makeService({ missionRepo, missionLogSave });

    vi.spyOn(service, 'findOne').mockResolvedValue({
      id: 1,
      volunteerTeamId: null,
      responsibleVolunteerId: null,
      status: from,
    } as never);

    await service.changeStatus(actor, 1, { status: to });

    expect(missionRepo.save).toHaveBeenCalled();
    expect(missionLogSave).toHaveBeenCalledWith(
      expect.objectContaining({ fromStatus: from, toStatus: to }),
    );
  }

  it('DRAFT → TODO', () =>
    expectMissionTransitionAllowed(VolunteerMissionStatus.DRAFT, VolunteerMissionStatus.TODO));
  it('DRAFT → CANCELLED', () =>
    expectMissionTransitionAllowed(VolunteerMissionStatus.DRAFT, VolunteerMissionStatus.CANCELLED));
  it('TODO → IN_PROGRESS', () =>
    expectMissionTransitionAllowed(
      VolunteerMissionStatus.TODO,
      VolunteerMissionStatus.IN_PROGRESS,
    ));
  it('TODO → DONE', () =>
    expectMissionTransitionAllowed(VolunteerMissionStatus.TODO, VolunteerMissionStatus.DONE));
  it('TODO → NOT_DONE', () =>
    expectMissionTransitionAllowed(VolunteerMissionStatus.TODO, VolunteerMissionStatus.NOT_DONE));
  it('TODO → CANCELLED', () =>
    expectMissionTransitionAllowed(VolunteerMissionStatus.TODO, VolunteerMissionStatus.CANCELLED));
  it('IN_PROGRESS → DONE', () =>
    expectMissionTransitionAllowed(
      VolunteerMissionStatus.IN_PROGRESS,
      VolunteerMissionStatus.DONE,
    ));
  it('IN_PROGRESS → NOT_DONE', () =>
    expectMissionTransitionAllowed(
      VolunteerMissionStatus.IN_PROGRESS,
      VolunteerMissionStatus.NOT_DONE,
    ));
  it('IN_PROGRESS → CANCELLED', () =>
    expectMissionTransitionAllowed(
      VolunteerMissionStatus.IN_PROGRESS,
      VolunteerMissionStatus.CANCELLED,
    ));
});

// ─── Transitions de statut de mission — invalides ────────────────────────────

describe('changeStatus (mission) — transitions invalides', () => {
  async function expectMissionTransitionRejected(
    from: VolunteerMissionStatus,
    to: VolunteerMissionStatus,
  ) {
    const service = makeService({ missionRepo: makeMockMissionRepo(from) });

    vi.spyOn(service, 'findOne').mockResolvedValue({
      id: 1,
      volunteerTeamId: null,
      responsibleVolunteerId: null,
      status: from,
    } as never);

    await expect(service.changeStatus(ADMIN, 1, { status: to })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  }

  it('DONE → TODO est invalide', () =>
    expectMissionTransitionRejected(VolunteerMissionStatus.DONE, VolunteerMissionStatus.TODO));

  it('DONE → IN_PROGRESS est invalide', () =>
    expectMissionTransitionRejected(
      VolunteerMissionStatus.DONE,
      VolunteerMissionStatus.IN_PROGRESS,
    ));

  it('CANCELLED → TODO est invalide', () =>
    expectMissionTransitionRejected(VolunteerMissionStatus.CANCELLED, VolunteerMissionStatus.TODO));

  it('NOT_DONE → DONE est invalide', () =>
    expectMissionTransitionRejected(VolunteerMissionStatus.NOT_DONE, VolunteerMissionStatus.DONE));
});

// ─── Journalisation des transitions de mission ───────────────────────────────

describe('changeStatus (mission) — journalisation', () => {
  it('enregistre un log avec reason et isForced', async () => {
    const missionLogSave = vi.fn().mockResolvedValue({});
    const service = makeService({ missionLogSave });

    vi.spyOn(service, 'findOne').mockResolvedValue({
      id: 1,
      volunteerTeamId: null,
      responsibleVolunteerId: null,
      status: VolunteerMissionStatus.TODO,
    } as never);

    await service.changeStatus(ADMIN, 1, {
      status: VolunteerMissionStatus.IN_PROGRESS,
      reason: 'Intervention urgente',
      force: true,
    });

    expect(missionLogSave).toHaveBeenCalledWith(
      expect.objectContaining({
        missionId: 1,
        fromStatus: VolunteerMissionStatus.TODO,
        toStatus: VolunteerMissionStatus.IN_PROGRESS,
        changedByUserId: ADMIN.id,
        reason: 'Intervention urgente',
        isForced: true,
      }),
    );
  });
});

// ─── listShiftsFiltered (planning / kanban) ──────────────────────────────────

describe('listShiftsFiltered', () => {
  const mkShift = (
    id: number,
    teamId: number | null,
    startAt: string,
    endAt: string,
    assignments: { status: string }[] = [],
    responsibleVolunteerId: number | null = null,
  ) => ({
    id,
    missionId: 100 + id,
    startAt: new Date(startAt),
    endAt: new Date(endAt),
    status: VolunteerShiftStatus.TODO,
    isOptional: false,
    mission: {
      id: 100 + id,
      volunteerTeamId: teamId,
      volunteerTeam: teamId ? { id: teamId, code: `TEAM${teamId}` } : null,
      responsibleVolunteerId,
    },
    assignments,
  });

  function makeShiftsService(
    shifts: unknown[],
    opts: { volunteer?: unknown; memberships?: unknown[] } = {},
  ) {
    const find = vi.fn().mockResolvedValue(shifts);
    const service = new VolunteerMissionsService(
      {} as never,
      { find } as never,
      { findOneBy: vi.fn() } as never,
      { findOne: vi.fn().mockResolvedValue(opts.volunteer ?? null) } as never,
      { find: vi.fn().mockResolvedValue(opts.memberships ?? []) } as never,
      { save: vi.fn() } as never,
      { save: vi.fn() } as never,
    );
    return Object.assign(service, { shiftsFind: find });
  }

  it('retourne tous les créneaux avec compteurs pour un ADMIN (annulées exclues du compteur actif)', async () => {
    const service = makeShiftsService([
      mkShift(1, 7, '2027-10-31T06:30:00.000Z', '2027-10-31T09:30:00.000Z', [
        { status: 'CONFIRMED' },
        { status: 'PROVISIONAL' },
        { status: 'CANCELLED' },
      ]),
      mkShift(2, null, '2027-10-31T08:00:00.000Z', '2027-10-31T10:00:00.000Z'),
    ]);

    const result = await service.listShiftsFiltered(ADMIN, {});

    expect(result).toHaveLength(2);
    expect(result[0].activeAssignmentsCount).toBe(2);
    expect(result[0].confirmedAssignmentsCount).toBe(1);
  });

  it('filtre par équipes (csv) en base : les autres équipes et transversales ne sont pas chargées', async () => {
    // La base ne renvoie déjà que l'équipe 7 (le filtre est dans le WHERE).
    const service = makeShiftsService([
      mkShift(1, 7, '2027-10-31T06:30:00.000Z', '2027-10-31T09:30:00.000Z'),
    ]);

    const result = await service.listShiftsFiltered(ADMIN, { volunteerTeamIds: '7' });

    expect(result.map((shift) => shift.id)).toEqual([1]);
    const where = service.shiftsFind.mock.calls[0][0].where;
    expect(where.mission.volunteerTeamId._type).toBe('in');
    expect(where.mission.volunteerTeamId._value).toEqual([7]);
  });

  it('applique le filtre de statut en base et refuse un statut inconnu', async () => {
    const service = makeShiftsService([]);
    await service.listShiftsFiltered(ADMIN, { status: VolunteerShiftStatus.IN_PROGRESS });
    expect(service.shiftsFind.mock.calls[0][0].where.status).toBe(
      VolunteerShiftStatus.IN_PROGRESS,
    );

    await expect(
      service.listShiftsFiltered(ADMIN, { status: 'PASUNSTATUT' as VolunteerShiftStatus }),
    ).rejects.toThrow(BadRequestException);
  });

  it('filtre par période en incluant les créneaux qui chevauchent [from, to]', async () => {
    const service = makeShiftsService([
      mkShift(1, 7, '2027-10-30T22:00:00.000Z', '2027-10-31T01:00:00.000Z'),
      mkShift(2, 7, '2027-11-02T06:30:00.000Z', '2027-11-02T09:30:00.000Z'),
      mkShift(3, 7, '2027-11-05T06:30:00.000Z', '2027-11-05T09:30:00.000Z'),
    ]);

    const result = await service.listShiftsFiltered(ADMIN, {
      from: '2027-10-31',
      to: '2027-11-03',
    });

    expect(result.map((shift) => shift.id)).toEqual([1, 2]);
  });

  it('refuse une période from > to', async () => {
    const service = makeShiftsService([]);
    await expect(
      service.listShiftsFiltered(ADMIN, { from: '2027-11-03', to: '2027-10-31' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('restreint un utilisateur équipe à ses équipes (memberships)', async () => {
    const service = makeShiftsService(
      [
        mkShift(1, 7, '2027-10-31T06:30:00.000Z', '2027-10-31T09:30:00.000Z'),
        mkShift(2, 8, '2027-10-31T06:30:00.000Z', '2027-10-31T09:30:00.000Z'),
        mkShift(3, 8, '2027-10-31T08:00:00.000Z', '2027-10-31T10:00:00.000Z', [], 42),
      ],
      {
        volunteer: { id: 42, user: { id: 3 } },
        memberships: [{ volunteerTeamId: 7 }],
      },
    );

    const result = await service.listShiftsFiltered(VOLUNTEER_WRITER, {});

    expect(result.map((shift) => shift.id)).toEqual([1, 3]);
  });
});
