import { BadRequestException, ConflictException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { describe, expect, it } from 'vitest';
import { ProgramChangeLog, ProgramSequence, ProgramSequenceStatus } from '../entities';
import { ProgramRecalcService } from './program-recalc.service';
import { ProgramService } from './program.service';

const DATE = '2027-10-31';
const USER = { id: 7, email: 'coord@allegria.local', roles: ['COORDINATOR'] };

type Row = Record<string, unknown>;
function seq(id: number, location: string, start: string, prev: number | null, extra: Row = {}) {
  const h = Number(start.slice(0, 2));
  const m = start.slice(3, 5);
  return {
    id, eventDate: DATE, location, title: `Seq ${id}`, startTime: start, durationMinutes: 60,
    endTime: `${String(h + 1).padStart(2, '0')}:${m}`, status: ProgramSequenceStatus.MOBILE,
    previousSequenceId: prev, anchorSequenceId: null, placeId: null, roomId: null,
    volunteerTeamId: null, notes: null, missionIds: [], documentLinks: [], frozenByUserId: null, frozenAt: null,
    minDurationMinutes: null, minMarginMinutes: null, volunteerTeam: null, frozenByUser: null, ...extra,
  } as unknown as ProgramSequence;
}

const PLACES: Record<number, string> = { 5: 'Gymnase', 6: 'Grande salle', 7: 'Cour' };
function setup(rows: ProgramSequence[], boundSequenceIds: number[] = []) {
  const state = { sequences: rows, logs: [] as ProgramChangeLog[], nextId: 900 };
  const manager = {
    find: async (_e: unknown, o: { where?: Row } = {}) =>
      (_e === ProgramSequence ? (state.sequences as unknown as Row[]) : (state.logs as unknown as Row[])).filter((i) =>
        Object.entries(o.where ?? {}).every(([k, v]) => i[k] === v)),
    findOne: async (_e: unknown, o: { where: { id: number } }) => state.sequences.find((s) => s.id === o.where.id) ?? null,
    findOneOrFail: async (_e: unknown, o: { where: { id: number } }) => state.sequences.find((s) => s.id === o.where.id) as ProgramSequence,
    create: (_e: unknown, d: object) => ({ ...d }),
    save: async (d: Row) => { const log = { ...d, id: state.nextId++ }; state.logs.push(log as unknown as ProgramChangeLog); return log; },
    update: async (_e: unknown, id: number, patch: object) => {
      const i = state.sequences.findIndex((s) => s.id === id);
      state.sequences[i] = { ...state.sequences[i], ...patch };
    },
    query: async (_sql: string, p: unknown[]) => (boundSequenceIds.includes(p[0] as number) ? [{ shift_id: 1 }] : []),
  };
  const dataSource = { query: async () => [], manager, transaction: async (w: (m: typeof manager) => Promise<unknown>) => w(manager) } as unknown as DataSource;
  const timing = { lock: async () => undefined, assertMembership: async () => undefined };
  const places = {
    resolveLocation: async (placeId: number, roomId: number | null) => {
      if (!PLACES[placeId]) throw new BadRequestException('Lieu introuvable');
      return { placeId, roomId, text: roomId ? `${PLACES[placeId]} · Salle ${roomId}` : PLACES[placeId] };
    },
  };
  const service = new ProgramService(dataSource, new ProgramRecalcService(), timing as never, places as never);
  const get = (id: number) => state.sequences.find((s) => s.id === id) as unknown as Row;
  return { state, service, get };
}

const lanes = () => [
  seq(1, 'Grande salle', '08:00', null), seq(2, 'Grande salle', '09:00', 1), seq(3, 'Grande salle', '10:00', 2),
];

describe('updateSequence : rattachement à un lieu (déplacement de ligne)', () => {
  it('ligne cible vide : déplace, garde les horaires, reconnecte l\'ancien voisin, journalise', async () => {
    const { service, get, state } = setup(lanes());
    await service.updateSequence(USER, 2, { placeId: 7 });
    expect(get(2)).toMatchObject({ location: 'Cour', placeId: 7, previousSequenceId: null, startTime: '09:00', endTime: '10:00' });
    expect(get(3).previousSequenceId).toBe(1);
    expect(state.logs).toHaveLength(1);
    expect(String((state.logs[0] as unknown as Row).comment)).toContain('« Grande salle » → « Cour »');
  });

  it('ligne cible non vide : ajoute en fin de ligne si aucun chevauchement', async () => {
    const { service, get } = setup([...lanes(), seq(10, 'Gymnase', '07:00', null)]);
    await service.updateSequence(USER, 3, { placeId: 5 });
    expect(get(3)).toMatchObject({ location: 'Gymnase', previousSequenceId: 10, startTime: '10:00' });
    expect(get(2).previousSequenceId).toBe(1);
  });

  it('refuse si le début chevauche la fin de la ligne cible, sans rien écrire', async () => {
    const { service, get, state } = setup([...lanes(), seq(10, 'Gymnase', '09:30', null)]);
    await expect(service.updateSequence(USER, 3, { placeId: 5 })).rejects.toBeInstanceOf(ConflictException);
    expect(get(3)).toMatchObject({ location: 'Grande salle', previousSequenceId: 2, placeId: null });
    expect(state.logs).toHaveLength(0);
  });

  it('refuse une séquence figée', async () => {
    const { service, get } = setup([seq(1, 'Grande salle', '08:00', null, { status: ProgramSequenceStatus.FROZEN })]);
    await expect(service.updateSequence(USER, 1, { placeId: 7 })).rejects.toThrow(/figée/);
    expect(get(1).location).toBe('Grande salle');
  });

  it('refuse si des branches parallèles lui sont rattachées', async () => {
    const { service } = setup([...lanes(), seq(20, 'Annexe', '10:00', null, { anchorSequenceId: 3 })]);
    await expect(service.updateSequence(USER, 3, { placeId: 7 })).rejects.toThrow(/branches parallèles/);
  });

  it('refuse une séquence elle-même ancrée (branche), sans la détacher de son repère', async () => {
    const { service, get } = setup([...lanes(), seq(20, 'Annexe', '10:00', null, { anchorSequenceId: 3 })]);
    await expect(service.updateSequence(USER, 20, { placeId: 7 })).rejects.toThrow(/ancrée/);
    expect(get(20)).toMatchObject({ location: 'Annexe', anchorSequenceId: 3 });
  });

  it('refuse si elle pilote des horaires de créneaux bénévoles', async () => {
    const { service } = setup(lanes(), [2]);
    await expect(service.updateSequence(USER, 2, { placeId: 7 })).rejects.toThrow(/horaires bénévoles/);
  });

  it('la fin de la ligne cible ignore les branches ancrées ; fin non unique = refus explicite', async () => {
    const withBranch = setup([...lanes(), seq(10, 'Gymnase', '06:00', null), seq(11, 'Gymnase', '15:00', null, { anchorSequenceId: 1 })]);
    await withBranch.service.updateSequence(USER, 3, { placeId: 5 });
    expect(withBranch.get(3).previousSequenceId).toBe(10);
    const broken = setup([...lanes(), seq(10, 'Gymnase', '06:00', null), seq(12, 'Gymnase', '06:30', null)]);
    await expect(broken.service.updateSequence(USER, 3, { placeId: 5 })).rejects.toThrow(/incohérente/);
  });

  it('même ligne (nom du lieu ou lieu · salle) : lien seul, libellé et ligne inchangés, salle conservée', async () => {
    const rows = [seq(1, 'Grande salle · Salle 3', '08:00', null, { placeId: 6, roomId: 3 })];
    const { service, get, state } = setup(rows);
    await service.updateSequence(USER, 1, { placeId: 6 });
    expect(get(1)).toMatchObject({ location: 'Grande salle · Salle 3', placeId: 6, roomId: 3, previousSequenceId: null });
    expect(String((state.logs[0] as unknown as Row).comment)).not.toContain('→');
    const plain = setup(lanes());
    await plain.service.updateSequence(USER, 2, { placeId: 6 });
    expect(plain.get(2)).toMatchObject({ location: 'Grande salle', placeId: 6, previousSequenceId: 1 });
  });

  it('placeId null détache sans changer ligne ni libellé', async () => {
    const { service, get } = setup([seq(1, 'Cour', '08:00', null, { placeId: 7 })]);
    await service.updateSequence(USER, 1, { placeId: null });
    expect(get(1)).toMatchObject({ location: 'Cour', placeId: null, roomId: null });
  });

  it('entrées invalides refusées en 400 avant toute écriture', async () => {
    const { service, state } = setup(lanes());
    for (const bad of [{ placeId: 1.5 }, { placeId: '5' as unknown as number }, { placeId: 0 }, { placeId: 5, roomId: -1 }, { placeId: null, roomId: 2 }, { placeId: 999 }]) {
      await expect(service.updateSequence(USER, 2, bad)).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(state.logs).toHaveLength(0);
  });
});
