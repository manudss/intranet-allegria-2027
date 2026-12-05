import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { TrajetsService } from './trajets.service';

/** Données fictives : un trajet, deux lieux. */

const trajetRow = (overrides: Record<string, unknown> = {}) => ({
  id: 1,
  name: 'Salle des fêtes vers halle (exemple)',
  status: 'DRAFT',
  fromPlaceId: 1,
  toPlaceId: 2,
  fromPlace: { name: 'Salle des fêtes (exemple)' },
  toPlace: { name: 'Halle (exemple)' },
  geometry: { type: 'LineString', coordinates: [[4.38, 45.43], [4.39, 45.44]] },
  waypoints: null,
  steps: [],
  vigilances: [],
  posts: [],
  walkSpeedKmh: 3,
  marginMinutes: 10,
  distanceM: null,
  walkMinutes: null,
  durationMinutes: null,
  notes: null,
  ...overrides,
});

const build = () => {
  const rows = [trajetRow()];
  const trajets = {
    create: vi.fn((v: unknown) => ({ ...(v as object) })),
    save: vi.fn(async (v: unknown) => ({ ...(v as object), id: 1 })),
    find: vi.fn(async () => rows),
    findOne: vi.fn(async ({ where }: { where: { id: number } }) => rows.find((r) => r.id === where.id) ?? null),
    delete: vi.fn(async () => undefined),
  };
  const qb = () => ({
    select: vi.fn().mockReturnThis(),
    addSelect: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    groupBy: vi.fn().mockReturnThis(),
    getCount: vi.fn(async () => 2),
    getRawMany: vi.fn(async () => []),
  });
  const places = { createQueryBuilder: vi.fn(qb) };
  const sequences = { createQueryBuilder: vi.fn(qb), find: vi.fn(async () => []), update: vi.fn(async () => ({ affected: 1 })) };
  const service = new TrajetsService(trajets as never, places as never, sequences as never);
  return { service, trajets };
};

const baseDto = { name: 'Trajet (exemple)', fromPlaceId: 1, toPlaceId: 2 };

describe('TrajetsService : points de passage calés sur les rues', () => {
  it('enregistre les points de passage et les renvoie avec le trajet', async () => {
    const { service, trajets } = build();
    const waypoints = [[4.38, 45.43], [4.39, 45.44]];
    const out = await service.update(1, { ...baseDto, waypoints } as never);
    const saved = trajets.save.mock.calls[0][0] as { waypoints: unknown };
    expect(saved.waypoints).toEqual(waypoints);
    expect(out.waypoints).toEqual(waypoints);
  });

  it('null efface les points de passage (retour au tracé à la main)', async () => {
    const { service, trajets } = build();
    await service.update(1, { ...baseDto, waypoints: [[4.38, 45.43], [4.39, 45.44]] } as never);
    await service.update(1, { ...baseDto, waypoints: null } as never);
    const saved = trajets.save.mock.calls[1][0] as { waypoints: unknown };
    expect(saved.waypoints).toBeNull();
  });

  it('refuse un point invalide, un seul point, ou plus de 25 points', async () => {
    const { service } = build();
    await expect(service.update(1, { ...baseDto, waypoints: [[4.38]] } as never)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.update(1, { ...baseDto, waypoints: [[4.38, 45.43]] } as never)).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.update(1, { ...baseDto, waypoints: Array.from({ length: 26 }, (_, i) => [4 + i / 1000, 45]) } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
