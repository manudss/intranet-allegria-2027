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
    expect(data.figures).toEqual([]);
    expect(queries.some((q) => q.includes('FROM participants'))).toBe(false);
  });

  it('compte seulement les modules en portée « tout »', async () => {
    const { service } = build({
      PARTICIPANTS: { pairs: [{ level: 'VIEW', scope: 'ALL' }] },
      VOLUNTEER_DIRECTORY: { pairs: [{ level: 'VIEW', scope: 'GROUPS' }] },
    });
    const data = await service.forUser({ id: 1, email: 'a@b.fr', roles: [] });
    expect(data.figures.map((f) => f.key)).toEqual(['participants']);
  });

  it('déduit les tâches admin des demandes en attente', async () => {
    const { service } = build({ ADMIN: { pairs: [{ level: 'MANAGE', scope: 'ALL' }] } });
    const data = await service.forUser({ id: 1, email: 'a@b.fr', roles: ['ADMIN'] });
    expect(data.tasks.map((t) => t.key)).toEqual(['access-requests', 'applications']);
    expect(data.tasks[0].count).toBe(3);
  });
});
