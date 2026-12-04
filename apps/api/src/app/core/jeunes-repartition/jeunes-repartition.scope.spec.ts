import { describe, expect, it } from 'vitest';
import { JeunesRepartitionService } from './jeunes-repartition.service';

const team = (id: number) => ({ id, name: 'T' + id, maxSize: 10, members: [] });
const part = (id: number, groupId: number) => ({ id, group: { id: groupId } });

function build(showGlobal = false) {
  const teams = [team(1), team(2)];
  const parts = [part(1, 5), part(2, 6)];
  const pick = (rows: any[]) => ({
    find: async (o?: any) => {
      const ids = o?.where?.id?._value;
      return ids ? rows.filter((r) => ids.includes(r.id)) : rows;
    },
  });
  return new (JeunesRepartitionService as any)(
    pick(parts), pick(teams), pick([]), pick([]), { getOption: async () => showGlobal },
  ) as JeunesRepartitionService;
}

describe('répartition jeunes par portée de délégation', () => {
  it('équipes : toutes les équipes, sans lien avec une délégation', async () => {
    const rows = await build().searchTeams({} as any);
    expect(rows.map((r) => r.id)).toEqual([1, 2]);
  });
  it('apply refuse un jeune hors portée', async () => {
    const svc = build();
    await expect(svc.apply({ assignments: [{ participantId: 2, teamId: 1 }] } as any, { all: false, groupIds: [5] })).rejects.toThrow();
  });
  it('propose refuse hors portée et sans portée', async () => {
    const svc = build();
    await expect(svc.propose({ participantIds: [2], teamIds: [1] } as any, { all: false, groupIds: [5] })).rejects.toThrow();
    await expect(
      svc.propose({ participantIds: [1], teamIds: [1] } as any, { all: false, groupIds: [] }),
    ).rejects.toThrow();
  });
});
