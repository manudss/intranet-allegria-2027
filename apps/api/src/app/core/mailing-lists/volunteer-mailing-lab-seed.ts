import { buildManagedListAddress } from './mailing-list-domain';
import type { VolunteerListSnapshot } from './volunteer-list-projection';

/** Fixed synthetic accounts; this seed has no DB URL, passwords or transport. */
export function volunteerMailingLabSeed(listDomain?: string) {
  const accounts = [
    { id: 1, email: 'copil@volunteer.example', name: 'COPIL fictif' },
    { id: 2, email: 'owner@volunteer.example', name: 'Membre de préparation fictif' },
    { id: 3, email: 'digest@volunteer.example', name: 'Bénévole fictif, récap' },
    { id: 4, email: 'reader@volunteer.example', name: 'Bénévole fictif, équipe' },
    { id: 5, email: 'dayof@volunteer.example', name: 'Bénévole fictif, sans équipe' },
  ] as const;
  const address = (slug: string) =>
    buildManagedListAddress(`alegria-fixture-${slug}`, 'lab', listDomain);
  const assignment = (volunteerId: number, volunteerTeamId: number) => ({
    volunteerId,
    volunteerTeamId,
    startAt: null,
    endAt: null,
  });
  const snapshot: VolunteerListSnapshot = {
    date: '2027-10-31',
    teams: [
      {
        id: 10,
        parentTeamId: null,
        organizationKind: 'COPIL',
        isActive: true,
        name: 'COPIL fictif',
      },
      {
        id: 11,
        parentTeamId: 10,
        organizationKind: 'COMMISSION',
        isActive: true,
        name: 'Commission fictive',
      },
      {
        id: 12,
        parentTeamId: 11,
        organizationKind: 'SUB_COMMISSION',
        isActive: true,
        name: 'Sous-commission fictive',
      },
      {
        id: 13,
        parentTeamId: 12,
        organizationKind: 'TEAM',
        isActive: true,
        name: 'Équipe fictive',
      },
    ],
    volunteers: accounts.map((x) => ({ volunteerId: x.id, verifiedAddress: x.email })),
    assignments: [
      assignment(1, 10),
      assignment(1, 11),
      assignment(2, 11),
      assignment(2, 12),
      assignment(3, 12),
      assignment(4, 13),
    ],
    dayOfDirectAssignments: [assignment(5, 12)],
    preferences: [{ address: address('benevoles'), volunteerId: 3, delivery: 'plaintext_digests' }],
    rules: [
      {
        teamId: 13,
        address: address('equipe'),
        managerTeamId: 12,
        policy: 'team-discussion',
        audience: 'only-team',
        includeManagersInAudience: true,
        weeklyDigestEnabled: false,
      },
      {
        teamId: 11,
        address: address('responsables'),
        managerTeamId: 11,
        policy: 'team-discussion',
        audience: 'preparation-instance',
        includeManagersInAudience: false,
        weeklyDigestEnabled: false,
      },
      {
        teamId: 11,
        address: address('commissions'),
        managerTeamId: 11,
        policy: 'moderated-broadcast',
        audience: 'preparation-branch',
        includeManagersInAudience: false,
        weeklyDigestEnabled: false,
      },
      {
        teamId: 11,
        address: address('benevoles'),
        managerTeamId: 11,
        policy: 'moderated-broadcast',
        audience: 'operational-branch',
        includeManagersInAudience: false,
        weeklyDigestEnabled: true,
      },
      {
        teamId: 10,
        address: address('copil'),
        managerTeamId: 10,
        policy: 'copil-broadcast',
        audience: 'all-volunteers',
        includeManagersInAudience: false,
        weeklyDigestEnabled: false,
      },
    ],
  };
  return { accounts, snapshot };
}
