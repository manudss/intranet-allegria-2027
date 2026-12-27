import {
  type DeliveryMode,
  type ListPolicy,
  type MailingListSpec,
  mailingAddress,
  managedListAddress,
  mailmanSettings,
} from './mailing-list-plan';

/** Compatibility contract with volunteer_teams; not a second persisted hierarchy. */
export interface VolunteerOrganizationNode {
  id: number;
  parentTeamId: number | null;
  organizationKind: 'COPIL' | 'COMMISSION' | 'SUB_COMMISSION' | 'TEAM' | null;
  isActive: boolean;
  name: string;
}

export interface VolunteerListAssignment {
  volunteerId: number;
  volunteerTeamId: number;
  startAt: string | null;
  endAt: string | null;
}

export interface VolunteerListAddress {
  volunteerId: number;
  /** Supplied only by a trusted server-side verification source, not by a profile field. */
  verifiedAddress: string | null;
}

export interface VolunteerListRule {
  teamId: number;
  address: string;
  policy: ListPolicy;
  weeklyDigestEnabled: boolean;
  audience:
    | 'only-team'
    | 'team-and-descendants'
    | 'preparation-instance'
    | 'preparation-branch'
    | 'operational-branch'
    | 'all-volunteers';
  managerTeamId: number;
  includeManagersInAudience: boolean;
}

export interface VolunteerListSnapshot {
  /** Local calendar day (Europe/Paris); an assignment end date is inclusive. */
  date: string;
  teams: readonly VolunteerOrganizationNode[];
  assignments: readonly VolunteerListAssignment[];
  /** Day-of volunteers attached without an operational team, never preparation members. */
  dayOfDirectAssignments?: readonly VolunteerListAssignment[];
  /** Full authoritative volunteer population; not inferred from team memberships. */
  volunteers: readonly VolunteerListAddress[];
  /** Only explicitly configured lists have a rule; a node's insertion configures none. */
  rules: readonly VolunteerListRule[];
  preferences: readonly { address: string; volunteerId: number; delivery: DeliveryMode }[];
}

type BlockReason =
  | 'inactive-team'
  | 'inactive-manager-team'
  | 'day-of-source-unavailable'
  | 'no-managers'
  | 'manager-outside-audience'
  | 'unverified-address'
  | 'shared-address'
  | 'unverified-manager';

export type ProjectionResult =
  | {
      teamId: number;
      address: string;
      ready: false;
      reasons: { reason: BlockReason; count: number }[];
    }
  | {
      teamId: number;
      ready: true;
      spec: MailingListSpec;
      /** Membres de l'audience écartés : sans adresse confirmée, ils ne reçoivent rien. */
      excluded: { reason: BlockReason; count: number }[];
    };

function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const test = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(test.valueOf()) && test.toISOString().slice(0, 10) === value;
}

function validId(value: number) {
  return Number.isSafeInteger(value) && value > 0;
}

function index<T>(rows: readonly T[], key: (row: T) => number) {
  const result = new Map<number, T>();
  for (const row of rows) {
    const id = key(row);
    if (!validId(id) || result.has(id))
      throw new Error('Invalid or duplicated snapshot identifier');
    result.set(id, row);
  }
  return result;
}

/** Pure and private. A blocked result never includes a partial roster that could be applied. */
export function projectVolunteerLists(input: VolunteerListSnapshot): ProjectionResult[] {
  if (!validDate(input.date)) throw new Error('Invalid snapshot date');
  const teams = index(input.teams, (team) => team.id);
  const volunteers = index(input.volunteers, (volunteer) => volunteer.volunteerId);
  const configuredAddresses = new Set(input.rules.map((rule) => managedListAddress(rule.address)));
  const children = new Map<number, number[]>();
  const activeTeams = new Set<number>();
  const visited = new Set<number>();
  const stack: [number, boolean][] = [];
  let root = false;
  for (const team of teams.values()) {
    if (team.parentTeamId === null) {
      if (team.organizationKind !== 'COPIL' && team.organizationKind !== null) {
        throw new Error('Non-root organization node has no parent');
      }
      if (team.organizationKind === 'COPIL') {
        if (root) throw new Error('Duplicate COPIL');
        root = true;
      }
      stack.push([team.id, true]);
    } else {
      const parent = teams.get(team.parentTeamId);
      if (
        !parent ||
        parent.organizationKind === null ||
        !team.organizationKind ||
        team.organizationKind === 'COPIL' ||
        (team.organizationKind === 'COMMISSION' && parent.organizationKind !== 'COPIL') ||
        (team.organizationKind === 'SUB_COMMISSION' && parent.organizationKind !== 'COMMISSION') ||
        (team.organizationKind === 'TEAM' &&
          !['COMMISSION', 'SUB_COMMISSION'].includes(parent.organizationKind))
      ) {
        throw new Error('Invalid organization parent for this node');
      }
      const siblings = children.get(parent.id) ?? [];
      siblings.push(team.id);
      children.set(parent.id, siblings);
    }
  }
  while (stack.length) {
    const [id, parentActive] = stack.pop() as [number, boolean];
    if (visited.has(id)) throw new Error('Organization contains a cycle');
    visited.add(id);
    const node = teams.get(id);
    const active = parentActive && node?.isActive === true;
    if (active) activeTeams.add(id);
    for (const child of children.get(id) ?? []) stack.push([child, active]);
  }
  if (visited.size !== teams.size) throw new Error('Organization contains an unreachable cycle');

  function activeMembers(assignments: readonly VolunteerListAssignment[], directDayOf = false) {
    const members = new Map<number, Set<number>>();
    for (const assignment of assignments) {
      if (!teams.has(assignment.volunteerTeamId) || !volunteers.has(assignment.volunteerId)) {
        throw new Error('Assignment points outside the complete snapshot');
      }
      if (
        directDayOf &&
        teams.get(assignment.volunteerTeamId)?.organizationKind !== 'SUB_COMMISSION'
      ) {
        throw new Error('A direct day-of assignment must target a sub-commission');
      }
      const { startAt, endAt } = assignment;
      if (
        (startAt !== null && !validDate(startAt)) ||
        (endAt !== null && !validDate(endAt)) ||
        (startAt !== null && endAt !== null && startAt > endAt)
      ) {
        throw new Error('Invalid assignment dates');
      }
      if (
        (startAt !== null && startAt > input.date) ||
        (endAt !== null && endAt < input.date) ||
        !activeTeams.has(assignment.volunteerTeamId)
      )
        continue;
      const users = members.get(assignment.volunteerTeamId) ?? new Set<number>();
      users.add(assignment.volunteerId);
      members.set(assignment.volunteerTeamId, users);
    }
    return members;
  }
  const members = activeMembers(input.assignments);
  const dayOfDirect = activeMembers(input.dayOfDirectAssignments ?? [], true);

  const preference = new Map<string, DeliveryMode>();
  for (const pref of input.preferences) {
    const address = managedListAddress(pref.address);
    const key = `${address}:${pref.volunteerId}`;
    if (
      !configuredAddresses.has(address) ||
      !volunteers.has(pref.volunteerId) ||
      preference.has(key) ||
      !['regular', 'plaintext_digests'].includes(pref.delivery)
    ) {
      throw new Error('Invalid or duplicated delivery preference');
    }
    preference.set(key, pref.delivery);
  }

  const allVerified = new Map<number, string>();
  const claims = new Map<string, number>();
  for (const volunteer of volunteers.values()) {
    if (!volunteer.verifiedAddress) continue;
    const address = mailingAddress(volunteer.verifiedAddress);
    allVerified.set(volunteer.volunteerId, address);
    claims.set(address, (claims.get(address) ?? 0) + 1);
  }

  const aliases = new Set<string>();
  return input.rules.map((rule) => {
    const team = teams.get(rule.teamId);
    const managerNode = teams.get(rule.managerTeamId);
    const address = managedListAddress(rule.address);
    if (
      aliases.has(address) ||
      !team ||
      !managerNode ||
      !['COPIL', 'COMMISSION', 'SUB_COMMISSION'].includes(managerNode.organizationKind ?? '')
    ) {
      throw new Error('Invalid or duplicated list rule');
    }
    aliases.add(address);
    let ancestor: VolunteerOrganizationNode | undefined = team;
    while (ancestor && ancestor.id !== managerNode.id && ancestor.parentTeamId !== null) {
      ancestor = teams.get(ancestor.parentTeamId);
    }
    // An isolated historical team can only adopt itself as an authority
    // after classification; a sibling or unrelated commission is never inherited.
    if (!ancestor || ancestor.id !== managerNode.id) {
      throw new Error('Manager team is outside the list organization chain');
    }
    const isCopil = team.organizationKind === 'COPIL';
    if (
      isCopil !== (rule.audience === 'all-volunteers') ||
      isCopil !== (rule.policy === 'copil-broadcast') ||
      (isCopil && rule.managerTeamId !== team.id) ||
      (['team-and-descendants', 'preparation-branch', 'operational-branch'].includes(
        rule.audience,
      ) &&
        rule.policy !== 'moderated-broadcast') ||
      (['preparation-instance', 'preparation-branch', 'operational-branch'].includes(
        rule.audience,
      ) &&
        !['COMMISSION', 'SUB_COMMISSION'].includes(team.organizationKind ?? '')) ||
      ![
        'only-team',
        'team-and-descendants',
        'preparation-instance',
        'preparation-branch',
        'operational-branch',
        'all-volunteers',
      ].includes(rule.audience)
    ) {
      throw new Error('List rule does not match the organizational scope');
    }

    const reasons: { reason: BlockReason; count: number }[] = [];
    const flag = (reason: BlockReason, count = 1) => {
      if (count) reasons.push({ reason, count });
    };
    if (rule.audience === 'operational-branch' && input.dayOfDirectAssignments === undefined) {
      flag('day-of-source-unavailable');
    }
    if (!activeTeams.has(team.id)) flag('inactive-team');
    if (!activeTeams.has(managerNode.id)) flag('inactive-manager-team');

    const managers = members.get(managerNode.id) ?? new Set<number>();
    if (!managers.size) flag('no-managers');
    const audience = new Set<number>();
    if (rule.audience === 'all-volunteers') {
      for (const id of volunteers.keys()) audience.add(id);
    } else {
      const remaining = [team.id];
      for (const id of remaining) {
        if (!activeTeams.has(id)) continue;
        const kind = teams.get(id)?.organizationKind;
        if (rule.audience === 'operational-branch') {
          for (const member of members.get(id) ?? []) audience.add(member);
          if (kind === 'SUB_COMMISSION')
            for (const member of dayOfDirect.get(id) ?? []) audience.add(member);
        } else if (rule.audience !== 'preparation-branch' || kind !== 'TEAM') {
          for (const member of members.get(id) ?? []) audience.add(member);
        }
        if (
          ['team-and-descendants', 'preparation-branch', 'operational-branch'].includes(
            rule.audience,
          )
        ) {
          remaining.push(...(children.get(id) ?? []));
        }
      }
    }
    if (rule.includeManagersInAudience) for (const id of managers) audience.add(id);
    flag('manager-outside-audience', [...managers].filter((id) => !audience.has(id)).length);

    const scoped = new Map<number, string>();
    const sharedAddresses = new Set<string>();
    for (const id of audience) {
      const email = allVerified.get(id);
      if (!email) continue;
      scoped.set(id, email);
      if ((claims.get(email) ?? 0) > 1) sharedAddresses.add(email);
    }
    // Décision d'Emmanuel (27/12) : seuls les comptes à adresse confirmée entrent dans une
    // liste. Un membre sans compte est écarté et compté, il ne bloque plus la liste entière.
    const excludedCount = audience.size - scoped.size;
    flag('shared-address', sharedAddresses.size);
    // Un gestionnaire sans adresse vérifiée bloque la liste : la modération doit rester tenue.
    flag('unverified-manager', [...managers].filter((id) => !scoped.has(id)).length);
    if (reasons.length) return { teamId: team.id, address, ready: false, reasons };
    const spec: MailingListSpec = {
      address,
      displayName:
        (
          {
            'preparation-instance': `${team.name} : responsables`,
            'preparation-branch': `${team.name} : préparation`,
            'operational-branch': `${team.name} : diffusion Jour J`,
          } as Record<string, string>
        )[rule.audience] ?? team.name,
      policy: rule.policy,
      weeklyDigestEnabled: rule.weeklyDigestEnabled,
      recipients: [...scoped].map(([id, email]) => ({
        email,
        delivery: preference.get(`${address}:${id}`) ?? 'regular',
      })),
      managers: [...managers].map((id) => {
        const email = scoped.get(id);
        if (!email) throw new Error('Manager did not resolve while preparing list');
        return email;
      }),
    };
    mailmanSettings(spec);
    return {
      teamId: team.id,
      ready: true,
      spec,
      excluded: excludedCount ? [{ reason: 'unverified-address', count: excludedCount }] : [],
    };
  });
}
