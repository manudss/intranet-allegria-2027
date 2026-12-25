import type {
  VolunteerListAssignment,
  VolunteerListSnapshot,
  VolunteerOrganizationNode,
} from './volunteer-list-projection';

export interface OrganizationRows {
  teams: VolunteerOrganizationNode[];
  assignments: VolunteerListAssignment[];
  volunteerIds: number[];
}

const SOURCE_SQL = `SELECT
  (SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.id), '[]'::jsonb) FROM (
    SELECT id, name, organization_kind AS "organizationKind", parent_team_id AS "parentTeamId", "isActive"
    FROM public.volunteer_teams
  ) AS t) AS teams,
  (SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.id), '[]'::jsonb) FROM (
    SELECT id, volunteer_id AS "volunteerId", volunteer_team_id AS "volunteerTeamId",
      "startAt"::text AS "startAt", "endAt"::text AS "endAt"
    FROM public.volunteer_team_memberships
  ) AS a) AS assignments,
  (SELECT coalesce(jsonb_agg(id ORDER BY id), '[]'::jsonb) FROM public.volunteers) AS "volunteerIds"`;

/** Read one PostgreSQL snapshot without reading volunteer emails or the free-text role. */
export async function readVolunteerListOrganization(
  query: (statement: string) => Promise<OrganizationRows[]>,
  options: Pick<
    VolunteerListSnapshot,
    'date' | 'rules' | 'preferences' | 'dayOfDirectAssignments'
  > & {
    /** Trusted enrollment proof for this same environment, already scoped to eligible volunteers. */
    verifiedByVolunteerId: ReadonlyMap<number, string>;
  },
): Promise<VolunteerListSnapshot> {
  // Missing tables/columns (e.g. before #95) are errors. No fallback to an empty roster.
  const result = await query(SOURCE_SQL);
  const payload = result[0];
  if (
    result.length !== 1 ||
    !payload ||
    !Array.isArray(payload.teams) ||
    !Array.isArray(payload.assignments) ||
    !Array.isArray(payload.volunteerIds)
  ) {
    throw new Error('Incomplete read of the volunteer organization');
  }
  return {
    date: options.date,
    rules: options.rules,
    preferences: options.preferences,
    dayOfDirectAssignments: options.dayOfDirectAssignments,
    teams: payload.teams,
    assignments: payload.assignments.map((a) => ({
      volunteerId: a.volunteerId,
      volunteerTeamId: a.volunteerTeamId,
      startAt: a.startAt,
      endAt: a.endAt,
    })),
    volunteers: payload.volunteerIds.map((volunteerId) => ({
      volunteerId,
      verifiedAddress: options.verifiedByVolunteerId.get(volunteerId) ?? null,
    })),
  };
}
