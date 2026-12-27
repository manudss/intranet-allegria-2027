import { describe, expect, it } from 'vitest';
import { type VolunteerListSnapshot, projectVolunteerLists } from './volunteer-list-projection';
import { planRoster } from './mailing-list-plan';

const email = (id: number) => `volunteer-${id}@fixture.example`;
const assignment = (
  volunteerId: number,
  volunteerTeamId: number,
  startAt: string | null = null,
  endAt: string | null = null,
) => ({ volunteerId, volunteerTeamId, startAt, endAt });
const base: VolunteerListSnapshot = {
  date: '2027-10-31',
  teams: [
    { id: 10, parentTeamId: null, organizationKind: 'COPIL', isActive: true, name: 'COPIL' },
    {
      id: 11,
      parentTeamId: 10,
      organizationKind: 'COMMISSION',
      isActive: true,
      name: 'Commission (fictive)',
    },
    {
      id: 12,
      parentTeamId: 11,
      organizationKind: 'SUB_COMMISSION',
      isActive: true,
      name: 'Sous-commission (fictive)',
    },
    {
      id: 13,
      parentTeamId: 12,
      organizationKind: 'TEAM',
      isActive: true,
      name: 'Équipe (fictive)',
    },
    {
      id: 14,
      parentTeamId: 11,
      organizationKind: 'TEAM',
      isActive: false,
      name: 'Équipe fermée (fictive)',
    },
    {
      id: 15,
      parentTeamId: null,
      organizationKind: null,
      isActive: true,
      name: 'Hors organigramme',
    },
    {
      id: 16,
      parentTeamId: 10,
      organizationKind: 'COMMISSION',
      isActive: true,
      name: 'Autre branche',
    },
  ],
  volunteers: [1, 2, 3, 4, 5, 6, 7].map((volunteerId) => ({
    volunteerId,
    verifiedAddress: email(volunteerId),
  })),
  assignments: [
    assignment(1, 10),
    assignment(2, 11),
    assignment(3, 12, '2027-10-30', '2027-10-31'),
    assignment(3, 13),
    assignment(4, 13, '2027-11-01'),
    assignment(5, 14),
    assignment(6, 15),
    assignment(7, 12, null, '2027-10-30'),
  ],
  preferences: [
    { address: 'alegria-commission@listes.example', volunteerId: 3, delivery: 'plaintext_digests' },
  ],
  rules: [
    {
      teamId: 11,
      managerTeamId: 11,
      address: 'alegria-commission@listes.example',
      policy: 'moderated-broadcast',
      weeklyDigestEnabled: true,
      audience: 'team-and-descendants',
      includeManagersInAudience: false,
    },
    {
      teamId: 13,
      managerTeamId: 12,
      address: 'alegria-equipe@listes.example',
      policy: 'team-discussion',
      weeklyDigestEnabled: false,
      audience: 'only-team',
      includeManagersInAudience: true,
    },
    {
      teamId: 10,
      managerTeamId: 10,
      address: 'alegria-benevoles@listes.example',
      policy: 'copil-broadcast',
      weeklyDigestEnabled: false,
      audience: 'all-volunteers',
      includeManagersInAudience: false,
    },
  ],
};

describe('Projection privée de l’organigramme et des adhésions', () => {
  it('ne crée aucune liste automatiquement pour des nœuds non configurés', () => {
    expect(projectVolunteerLists({ ...base, rules: [], preferences: [] })).toEqual([]);
    expect(projectVolunteerLists(base).map((x) => x.teamId)).toEqual([11, 13, 10]);
  });

  it('compose les audiences en respectant dates, branches, équipes fermées et déduplication', () => {
    const [group, leaf] = projectVolunteerLists(base);
    expect(group.ready && group.spec.recipients).toEqual([
      { email: email(2), delivery: 'regular' },
      { email: email(3), delivery: 'plaintext_digests' },
    ]);
    expect(leaf.ready && leaf.spec.recipients).toEqual([{ email: email(3), delivery: 'regular' }]);
    expect(leaf.ready && leaf.spec.managers).toEqual([email(3)]);
    expect(group.ready && group.spec.managers).toEqual([email(2)]);
  });

  it('ouvre le rôle d’auteur général au seul COPIL, et inclut les bénévoles non affectés dans son audience', () => {
    const general = projectVolunteerLists(base)[2];
    expect(general.ready && general.spec.recipients).toHaveLength(7);
    expect(general.ready && general.spec.managers).toEqual([email(1)]);
    if (!general.ready) throw new Error('La liste générale devrait être projetée');
    expect(
      planRoster(general.spec, []).filter(
        (op) => op.kind === 'add' && op.role === 'member' && op.posting === 'defer',
      ),
    ).toEqual([
      { kind: 'add', email: email(1), role: 'member', delivery: 'regular', posting: 'defer' },
    ]);
  });

  it('bloque les listes concernées si une adresse manque ou est partagée par deux personnes, sans roster partiel ni PII', () => {
    const volunteers = base.volunteers.map((v) => ({
      ...v,
      verifiedAddress:
        v.volunteerId === 2 ? null : v.volunteerId === 6 ? email(3) : v.verifiedAddress,
    }));
    expect(projectVolunteerLists({ ...base, volunteers })[0]).toEqual({
      teamId: 11,
      address: base.rules[0].address,
      ready: false,
      reasons: [
        { reason: 'unverified-address', count: 1 },
        { reason: 'shared-address', count: 1 },
        { reason: 'unverified-manager', count: 1 },
      ],
    });
  });

  it('n’utilise pas une autre branche pour accorder le rôle de gestion', () => {
    const rules = [{ ...base.rules[0], managerTeamId: 16 }];
    expect(() => projectVolunteerLists({ ...base, rules })).toThrow(
      'outside the list organization chain',
    );
  });

  it('ne remplace pas l’expiration d’une affectation responsable par une auto-habilitation', () => {
    const later = projectVolunteerLists({ ...base, date: '2027-11-01' })[1];
    expect(later).toEqual({
      teamId: 13,
      address: base.rules[1].address,
      ready: false,
      reasons: [{ reason: 'no-managers', count: 1 }],
    });
    const withoutManagerRecipient = {
      ...base,
      preferences: [],
      rules: [{ ...base.rules[1], includeManagersInAudience: false }],
      assignments: base.assignments.filter((m) => m.volunteerId !== 3 || m.volunteerTeamId !== 13),
    };
    expect(projectVolunteerLists(withoutManagerRecipient)[0]).toEqual({
      teamId: 13,
      address: base.rules[1].address,
      ready: false,
      reasons: [
        { reason: 'manager-outside-audience', count: 1 },
        { reason: 'unverified-manager', count: 1 },
      ],
    });
  });

  it('projette trois alias indépendants pour une même commission, avec déduplication par liste', () => {
    const addresses = ['responsables', 'preparation', 'diffusion'].map(
      (suffix) => `alegria-exemple-${suffix}@listes.example`,
    );
    const input: VolunteerListSnapshot = {
      ...base,
      assignments: [...base.assignments, assignment(2, 12), assignment(4, 13)],
      dayOfDirectAssignments: [
        assignment(4, 12),
        assignment(5, 12),
        assignment(7, 12, null, '2027-10-30'),
      ],
      rules: [
        {
          ...base.rules[0],
          address: addresses[0],
          audience: 'preparation-instance',
          policy: 'team-discussion',
        },
        { ...base.rules[0], address: addresses[1], audience: 'preparation-branch' },
        { ...base.rules[0], address: addresses[2], audience: 'operational-branch' },
      ],
      preferences: [{ address: addresses[1], volunteerId: 3, delivery: 'plaintext_digests' }],
    };
    const results = projectVolunteerLists(input);
    expect(results.map((x) => x.ready && x.spec.recipients.map((r) => r.email))).toEqual([
      [email(2)],
      [email(2), email(3)],
      [email(2), email(3), email(4), email(5)],
    ]);
    expect(
      results.map((x) => x.ready && x.spec.recipients.find((r) => r.email === email(3))?.delivery),
    ).toEqual([undefined, 'plaintext_digests', 'regular']);
    expect(results.map((x) => x.ready && x.spec.managers)).toEqual([
      [email(2)],
      [email(2)],
      [email(2)],
    ]);
    expect(projectVolunteerLists({ ...input, dayOfDirectAssignments: undefined })[2]).toEqual({
      teamId: 11,
      address: addresses[2],
      ready: false,
      reasons: [{ reason: 'day-of-source-unavailable', count: 1 }],
    });
    expect(() =>
      projectVolunteerLists({ ...input, rules: [...input.rules, input.rules[0]] }),
    ).toThrow('Invalid or duplicated list rule');
  });

  it('échoue sur un instantané partiel au lieu de préparer des retraits', () => {
    expect(() => projectVolunteerLists({ ...base, teams: base.teams.slice(2) })).toThrow(
      'Invalid organization parent',
    );
    expect(() => projectVolunteerLists({ ...base, volunteers: base.volunteers.slice(1) })).toThrow(
      'outside the complete snapshot',
    );
  });
});
