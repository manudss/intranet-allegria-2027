import { describe, expect, it } from 'vitest';
import { HomeService } from './home.service';

function build(grants: Record<string, { pairs: { level: string; scope: string }[] }>) {
  const queries: string[] = [];
  const dataSource = {
    query: async (sql: string) => {
      queries.push(sql);
      if (sql.includes('FROM volunteers WHERE user_id')) return [{ id: 1, firstName: 'Camille' }];
      if (sql.includes('volunteer_shift_assignments')) return [];
      return [{ n: 3 }];
    },
  };
  const access = { effective: async () => grants };
  const service = new HomeService(dataSource as never, access as never);
  return { service, queries };
}

describe('HomeService', () => {
  it('ne compte rien sans droit', async () => {
    const { service, queries } = build({});
    const data = await service.forUser({ id: 1, email: 'a@b.fr', roles: [] });
    expect(data.name).toBe('Camille');
    expect(data.tasks).toEqual([]);
    expect(data.kpis).toEqual([]);
    expect(data.housing).toBeNull();
    expect(data.gathering).toBeNull();
    expect(data.event.openDate).toBe('2027-10-31');
    expect(queries.some((q) => q.includes('FROM participants'))).toBe(false);
  });

  it('compte seulement les modules en portée « tout »', async () => {
    const { service } = build({
      PARTICIPANTS: { pairs: [{ level: 'VIEW', scope: 'ALL' }] },
      VOLUNTEER_DIRECTORY: { pairs: [{ level: 'VIEW', scope: 'GROUPS' }] },
    });
    const data = await service.forUser({ id: 1, email: 'a@b.fr', roles: [] });
    expect(data.kpis.map((f) => f.key)).toEqual(['families', 'youth']);
    expect(data.kpis[1].target).toBe(800);
    expect(data.housing).toBeNull();
  });

  it('déduit les tâches admin des demandes en attente', async () => {
    const { service } = build({ ADMIN: { pairs: [{ level: 'MANAGE', scope: 'ALL' }] } });
    const data = await service.forUser({ id: 1, email: 'a@b.fr', roles: ['ADMIN'] });
    expect(data.tasks.map((t) => t.key)).toEqual(['access-requests', 'applications']);
    expect(data.tasks[0].count).toBe(3);
  });

  it('remplit hébergement et rassemblement seulement avec les droits de lecture', async () => {
    const { service } = build({
      HOUSING: { pairs: [{ level: 'VIEW', scope: 'ALL' }] },
      GATHERING_GROUPS: { pairs: [{ level: 'VIEW', scope: 'ALL' }] },
    });
    const data = await service.forUser({ id: 1, email: 'a@b.fr', roles: [] });
    expect(data.housing?.needs.total).toBeGreaterThanOrEqual(0);
    expect(data.gathering).not.toBeNull();
    expect(data.kpis.map((k) => k.key)).toContain('housed');
  });
});
