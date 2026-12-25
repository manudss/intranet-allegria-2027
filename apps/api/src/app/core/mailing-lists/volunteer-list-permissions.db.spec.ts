import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import type { DataSource } from 'typeorm';
import { AccessRightsService } from '../access-rights/access-rights.service';
import { planRoster } from './mailing-list-plan';
import { projectVolunteerLists } from './volunteer-list-projection';
import { type OrganizationRows, readVolunteerListOrganization } from './volunteer-list-source';

const broadcastAlias = 'alegria-logistique-diffusion@listes.example';
const preparationAlias = 'alegria-logistique-responsables@listes.example';
const parentAddress = 'responsable-logistique@fixture.example';
const childAddress = 'responsable-transport@fixture.example';

describe('Diffusion et habilitation dans l’organigramme', () => {
  it('autorise la diffusion de la commission au membre enfant sans hériter de ses droits', async () => {
    const db = new PGlite();
    try {
      await db.exec(`
        CREATE TABLE volunteer_team_types(id int PRIMARY KEY, code text, "isActive" bool);
        CREATE TABLE volunteer_teams(id int PRIMARY KEY, name text, organization_kind text,
          parent_team_id int REFERENCES volunteer_teams(id), type_id int, "isActive" bool);
        CREATE TABLE volunteers(id int PRIMARY KEY, user_id int);
        CREATE TABLE volunteer_team_memberships(id int PRIMARY KEY, volunteer_id int,
          volunteer_team_id int, "startAt" date, "endAt" date);
        INSERT INTO volunteer_team_types VALUES (1,'LOGISTIQUE',true),(2,'TRANSPORT',true);
        INSERT INTO volunteer_teams VALUES
          (10,'COPIL fictif','COPIL',NULL,NULL,true),
          (11,'Logistique fictive','COMMISSION',10,1,true),
          (12,'Transport fictif','SUB_COMMISSION',11,2,true);
        INSERT INTO volunteers VALUES (21,101),(22,102);
        INSERT INTO volunteer_team_memberships VALUES (31,21,11,NULL,NULL),(32,22,12,NULL,NULL);
      `);
      const access = new AccessRightsService({
        query: async (statement: string, parameters: unknown[] = []) =>
          (await db.query(statement, parameters)).rows,
      } as DataSource);
      expect(await access.teamTypeCodesForUser(102)).toEqual(['TRANSPORT']);
      expect(await access.ownTeamContext(102)).toEqual({ volunteerIds: [22], teamIds: [12] });
      expect(await access.volunteerIdsForScopes(102, ['OWN_TEAM'])).toEqual([22]);
      expect(await access.teamTypeCodesForUser(101)).toEqual(['LOGISTIQUE']);
      expect(await access.ownTeamContext(101)).toEqual({ volunteerIds: [21], teamIds: [11] });
      const snapshot = await readVolunteerListOrganization(
        async (sql) => (await db.query<OrganizationRows>(sql)).rows,
        {
          date: '2027-10-31',
          verifiedByVolunteerId: new Map([
            [21, parentAddress],
            [22, childAddress],
          ]),
          preferences: [],
          dayOfDirectAssignments: [],
          rules: [
            {
              teamId: 11,
              managerTeamId: 11,
              address: broadcastAlias,
              policy: 'moderated-broadcast',
              audience: 'operational-branch',
              includeManagersInAudience: false,
              weeklyDigestEnabled: false,
            },
            {
              teamId: 11,
              managerTeamId: 11,
              address: preparationAlias,
              policy: 'team-discussion',
              audience: 'preparation-instance',
              includeManagersInAudience: false,
              weeklyDigestEnabled: false,
            },
          ],
        },
      );
      const [broadcast, responsibilities] = projectVolunteerLists(snapshot);
      if (!broadcast.ready || !responsibilities.ready)
        throw new Error('Projection fictive incomplète');
      expect(broadcast.spec.recipients.map((x) => x.email)).toEqual([parentAddress, childAddress]);
      expect(broadcast.spec.managers).toEqual([parentAddress]);
      expect(responsibilities.spec.recipients.map((x) => x.email)).toEqual([parentAddress]);
      expect(
        planRoster(broadcast.spec, []).filter(
          (op) => op.kind === 'add' && op.email === childAddress,
        ),
      ).toEqual([
        { kind: 'add', role: 'member', email: childAddress, delivery: 'regular', posting: 'hold' },
      ]);
    } finally {
      await db.close();
    }
  });
});
