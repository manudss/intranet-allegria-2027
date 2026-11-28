import { ConflictException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { PlacesService } from './places.service';

const grants = (modules: Record<string, 'VIEW' | 'EDIT'>) =>
  Object.fromEntries(Object.entries(modules).map(([m, level]) => [m, { pairs: [{ scope: 'ALL', level }] }])) as never;

function svc(queryImpl: (sql: string, p: unknown[]) => unknown[]) {
  const m = { query: vi.fn(async (sql: string, p: unknown[]) => queryImpl(sql, p)) };
  const dataSource = { transaction: async (f: (x: typeof m) => unknown) => f(m) };
  const places = { findOne: vi.fn(async () => ({ id: 1, name: 'Gymnase Test' })) };
  return { service: new PlacesService(places as never, {} as never, {} as never, {} as never, dataSource as never), m };
}

describe('À rattacher (action explicite)', () => {
  it('refuse sans droit de modification sur le module source', async () => {
    const { service, m } = svc(() => []);
    await expect(service.attachText(1, { source: 'volunteer_missions', text: 'Porte Ouest' }, grants({ PLACES: 'EDIT', OPERATIONAL_TEAMS: 'VIEW' }))).rejects.toBeInstanceOf(ForbiddenException);
    expect(m.query).not.toHaveBeenCalled();
  });
  it('rattache uniquement les textes exactement égaux et non rattachés', async () => {
    const { service, m } = svc(() => [[], 3]);
    const r = await service.attachText(1, { source: 'volunteer_missions', text: 'Porte Ouest' }, grants({ OPERATIONAL_TEAMS: 'EDIT' }));
    expect(r.updated).toBe(3);
    const sql = String(m.query.mock.calls[0][0]);
    expect(sql).toContain('"place_id" IS NULL AND "location" = $4');
    expect(m.query.mock.calls[0][1]).toEqual([1, null, 'Gymnase Test', 'Porte Ouest']);
  });
  it('programme : refuse si cela fusionnerait deux lignes de lieu d\'un même jour', async () => {
    const { service } = svc((sql) => (sql.includes('EXISTS') ? [{ '?column?': 1 }] : []));
    await expect(service.attachText(1, { source: 'program_sequences', text: 'Gymnase' }, grants({ AGENDA: 'EDIT' }))).rejects.toBeInstanceOf(ConflictException);
  });
});
