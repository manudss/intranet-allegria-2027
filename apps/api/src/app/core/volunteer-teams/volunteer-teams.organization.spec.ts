import { describe, expect, it } from 'vitest';
import { VolunteerTeamsService } from './volunteer-teams.service';

const teams = [
  { id: 10, name: 'COPIL', code: 'ORG_COPIL', organizationKind: 'COPIL', parentTeamId: null, isActive: true },
  { id: 11, name: 'Logistique', code: 'ORG_LOGISTIQUE', organizationKind: 'COMMISSION', parentTeamId: 10, isActive: true },
  { id: 12, name: 'Transport', code: 'ORG_LOG_TRANSPORT', organizationKind: 'SUB_COMMISSION', parentTeamId: 11, isActive: true },
  { id: 13, name: 'Accueil des cars', code: 'ACCUEIL_CARS', organizationKind: 'TEAM', parentTeamId: 12, isActive: true },
  { id: 14, name: 'Équipe historique', code: 'HISTORIQUE', organizationKind: null, parentTeamId: null, isActive: true },
];

function build() {
  const teamsRepo = { find: async () => teams };
  return new (VolunteerTeamsService as never as new (...args: unknown[]) => VolunteerTeamsService)(
    teamsRepo,
    {},
    {},
    {},
  );
}

describe('Organigramme des équipes pour les écrans', () => {
  it('rattache chaque équipe à sa commission ou sous-commission', async () => {
    const rows = await build().organization();
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get(13)?.commission).toEqual({
      id: 12,
      code: 'ORG_LOG_TRANSPORT',
      name: 'Transport',
      kind: 'SUB_COMMISSION',
    });
    expect(byId.get(11)?.commission).toEqual({
      id: 11,
      code: 'ORG_LOGISTIQUE',
      name: 'Logistique',
      kind: 'COMMISSION',
    });
  });

  it('ne rattache ni le pilotage ni une équipe hors organigramme', async () => {
    const rows = await build().organization();
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get(10)?.commission).toBeNull();
    expect(byId.get(14)?.commission).toBeNull();
  });

  it('ne boucle pas sur une chaîne de parents cyclique', async () => {
    const teamsRepo = {
      find: async () => [
        { id: 1, name: 'A', code: 'A', organizationKind: 'TEAM', parentTeamId: 2, isActive: true },
        { id: 2, name: 'B', code: 'B', organizationKind: 'TEAM', parentTeamId: 1, isActive: true },
      ],
    };
    const service = new (VolunteerTeamsService as never as new (
      ...args: unknown[]
    ) => VolunteerTeamsService)(teamsRepo, {}, {}, {});
    const rows = await service.organization();
    expect(rows.every((row) => row.commission === null)).toBe(true);
  });
});
