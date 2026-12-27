import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { projectVolunteerLists } from './volunteer-list-projection';
import { type OrganizationRows, readVolunteerListOrganization } from './volunteer-list-source';

describe('Lecture SQL de liaison avec le schéma d’organigramme', () => {
  it('exige les colonnes d’organisation et ne prend ni rôle libre ni adresse de fiche comme preuve', async () => {
    const db = new PGlite();
    const read = (verifiedByVolunteerId: ReadonlyMap<number, string>) =>
      readVolunteerListOrganization(async (sql) => (await db.query<OrganizationRows>(sql)).rows, {
        date: '2027-10-31',
        preferences: [],
        verifiedByVolunteerId,
        rules: [
          {
            teamId: 11,
            managerTeamId: 11,
            address: 'alegria-fixture@listes.example',
            policy: 'moderated-broadcast',
            weeklyDigestEnabled: true,
            audience: 'team-and-descendants',
            includeManagersInAudience: false,
          },
        ],
      });
    try {
      await db.exec(`
        CREATE TABLE public.volunteers(id integer PRIMARY KEY, email text);
        CREATE TABLE public.volunteer_teams(id integer PRIMARY KEY, name text NOT NULL, "isActive" boolean NOT NULL);
        CREATE TABLE public.volunteer_team_memberships(id integer PRIMARY KEY,
          volunteer_id integer NOT NULL REFERENCES public.volunteers(id),
          volunteer_team_id integer NOT NULL REFERENCES public.volunteer_teams(id),
          "startAt" date, "endAt" date, role text);
      `);
      await expect(read(new Map())).rejects.toThrow('organization_kind');
      await db.exec(`
        ALTER TABLE public.volunteer_teams ADD COLUMN organization_kind varchar(20),
          ADD COLUMN parent_team_id integer REFERENCES public.volunteer_teams(id);
        INSERT INTO public.volunteers VALUES
          (1, 'adresse-de-fiche@fixture.example'), (2, 'autre-adresse-de-fiche@fixture.example');
        INSERT INTO public.volunteer_teams VALUES
          (10, 'Bureau fictif', TRUE, 'COPIL', NULL),
          (11, 'Commission fictive', TRUE, 'COMMISSION', 10),
          (12, 'Équipe fictive', TRUE, 'TEAM', 11);
        INSERT INTO public.volunteer_team_memberships VALUES
          (1, 1, 11, NULL, NULL, NULL),
          (2, 2, 12, '2027-10-30', '2027-10-31', 'RESPONSABLE');
      `);
      // Seuls les comptes à adresse confirmée entrent dans la liste : le membre sans compte
      // est écarté et compté, la liste reste utilisable.
      const partial = await read(new Map([[1, 'compte-verifie@fixture.example']]));
      const [partialList] = projectVolunteerLists(partial);
      expect(partialList.ready).toBe(true);
      if (!partialList.ready) return;
      expect(partialList.spec.recipients.map((recipient) => recipient.email)).toEqual([
        'compte-verifie@fixture.example',
      ]);
      expect(partialList.excluded).toEqual([{ reason: 'unverified-address', count: 1 }]);
      const verified = await read(
        new Map([
          [1, 'compte-verifie@fixture.example'],
          [2, 'adresse-verifiee@fixture.example'],
        ]),
      );
      expect(verified.assignments[1]).toEqual({
        volunteerId: 2,
        volunteerTeamId: 12,
        startAt: '2027-10-30',
        endAt: '2027-10-31',
      });
      const result = projectVolunteerLists(verified)[0];
      expect(result.ready && result.spec.managers).toEqual(['compte-verifie@fixture.example']);
      expect(result.ready && result.spec.recipients.map((recipient) => recipient.email)).toEqual([
        'compte-verifie@fixture.example',
        'adresse-verifiee@fixture.example',
      ]);
    } finally {
      await db.close();
    }
  });
});
