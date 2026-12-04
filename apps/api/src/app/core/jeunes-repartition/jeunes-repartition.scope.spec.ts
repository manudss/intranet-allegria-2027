import { describe, expect, it } from 'vitest';
import { JeunesRepartitionService } from './jeunes-repartition.service';

// Régression, décembre 2026 (règle d'Emmanuel) : les équipes de rassemblement ne sont
// rattachées à aucune délégation — la répartition ne filtre plus rien par groupe,
// et les identifiants inconnus sont refusés.
const team = (id: number) => ({ id, name: 'T' + id, maxSize: 10, members: [] });
const part = (id: number) => ({ id });

function build() {
  const teams = [team(1), team(2)];
  const parts = [part(1), part(2)];
  const pick = (rows: any[]) => ({
    find: async (o?: any) => {
      const ids = o?.where?.id?._value;
      return ids ? rows.filter((r) => ids.includes(r.id)) : rows;
    },
  });
  return new (JeunesRepartitionService as any)(
    pick(parts),
    pick(teams),
    pick([]),
  ) as JeunesRepartitionService;
}

describe('répartition jeunes : aucun lien équipe/délégation', () => {
  it('équipes : toutes listées, sans filtre de délégation', async () => {
    const rows = await build().searchTeams({} as any);
    expect(rows.map((r) => r.id)).toEqual([1, 2]);
  });
  it('apply refuse un participant ou une équipe inconnu', async () => {
    const svc = build();
    await expect(
      svc.apply({ assignments: [{ participantId: 3, teamId: 1 }] } as any),
    ).rejects.toThrow();
    await expect(
      svc.apply({ assignments: [{ participantId: 1, teamId: 3 }] } as any),
    ).rejects.toThrow();
  });
  it('propose refuse un identifiant inconnu', async () => {
    const svc = build();
    await expect(svc.propose({ participantIds: [3], teamIds: [1] } as any)).rejects.toThrow();
    await expect(svc.propose({ participantIds: [1], teamIds: [3] } as any)).rejects.toThrow();
  });
});
