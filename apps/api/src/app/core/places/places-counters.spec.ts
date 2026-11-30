import { describe, expect, it, vi } from 'vitest';
import { PlacesService } from './places.service';

const g = (m: Record<string, { scope: string; level: 'VIEW' | 'EDIT' }>) =>
  Object.fromEntries(Object.entries(m).map(([k, v]) => [k, { pairs: [v] }])) as never;

function svc() {
  const qb: any = { leftJoinAndSelect: () => qb, orderBy: () => qb, addOrderBy: () => qb, andWhere: () => qb, getMany: async () => [{ id: 1, name: 'Lieu test', kind: 'OTHER', track: 'COMMON', rooms: [] }] };
  const queries: string[] = [];
  const dataSource = { query: vi.fn(async (sql: string) => { queries.push(sql); return [{ place_id: 1, n: '4' }]; }) };
  return { service: new PlacesService({ createQueryBuilder: () => qb } as never, {} as never, {} as never, {} as never, dataSource as never), queries };
}

describe('compteurs de la liste : jamais de relation masquée', () => {
  it('sans aucun droit source : ni compteur ni requête sur ces tables', async () => {
    const { service, queries } = svc();
    const [p] = await service.list({}, g({ PLACES: { scope: 'ALL', level: 'VIEW' } }));
    expect(p.counts).toEqual({});
    expect(queries).toHaveLength(0);
  });
  it('un module visible n\'expose que son propre compteur', async () => {
    const { service } = svc();
    const [p] = await service.list({}, g({ PLACES: { scope: 'ALL', level: 'VIEW' }, AGENDA: { scope: 'ALL', level: 'VIEW' } }));
    expect(Object.keys(p.counts)).toEqual(['events']);
  });
  it('portée « ses groupes » : pas de compteur de groupes (échec fermé)', async () => {
    const { service } = svc();
    const [p] = await service.list({}, g({ GATHERING_GROUPS: { scope: 'GROUPS', level: 'VIEW' } }));
    expect(p.counts).toEqual({});
  });
});
