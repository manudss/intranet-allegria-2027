import { describe, expect, it } from 'vitest';
import { HostingPlacementService } from './hosting-placement.service';

// Régression, décembre 2026 (règle d'Emmanuel) : les équipes ne sont rattachées à aucune
// délégation — un compte limité à des groupes ne voit aucune équipe sur le board
// d'hébergement, seuls ses participants restent visibles.
const p = (id: number) => ({ id, firstName: 'P' + id, lastName: 'N', sex: 'M', type: 'YOUTH', dateOfBirth: null });
const repo = (rows: unknown[]) => ({ find: async () => rows });

function build() {
  const teams = [
    { id: 1, name: 'E1', hostingGroup: { id: 10 } },
    { id: 2, name: 'E2', hostingGroup: { id: 11 } },
  ];
  const families = [
    { id: 1, familyName: 'Secret', city: 'X', hostingGroup: { id: 10 } },
    { id: 2, familyName: 'Autre', city: 'Y', hostingGroup: { id: 11 } },
  ];
  const hostingGroups = [
    { id: 10, name: 'H10' },
    { id: 11, name: 'H11' },
  ];
  const memberships = [
    { participant: p(1), team: { id: 1 } },
    { participant: p(2), team: { id: 2 } },
  ];
  const accessRights = {
    participantIdsInScope: async (scope: { all: boolean; groupIds?: number[] }, ids: number[]) =>
      scope.all ? new Set(ids) : new Set(ids.filter((i) => i === 1 && (scope.groupIds ?? []).includes(5))),
    assertParticipantInScope: async () => undefined,
  };
  return new (HostingPlacementService as any)(
    repo(hostingGroups), repo(teams), repo(families), repo(memberships), repo([]), accessRights,
  ) as HostingPlacementService;
}

describe('board : aucun lien équipe/délégation', () => {
  it('portée « tout » : tout est visible', async () => {
    const b = await build().board({ all: true });
    expect(b.members.map((m) => m.participantId)).toEqual([1, 2]);
    expect(b.families).toHaveLength(2);
    expect(b.teams).toHaveLength(2);
    expect(b.hostingGroups).toHaveLength(2);
  });
  it('portée groupes : participants du périmètre visibles, jamais les équipes ni les familles', async () => {
    const b = await build().board({ all: false, groupIds: [5] });
    expect(b.members.map((m) => m.participantId)).toEqual([1]);
    expect(b.teams).toEqual([]);
    expect(b.families).toEqual([]);
    expect(JSON.stringify(b)).not.toContain('Secret');
  });
  it('sans portée : rien de nominatif, ni équipe ni famille', async () => {
    const b = await build().board();
    expect(b.members).toEqual([]);
    expect(b.teams).toEqual([]);
    expect(b.families).toEqual([]);
  });
});
