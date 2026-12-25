import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { DataSource } from 'typeorm';
import { AddVolunteerOrganization1792100000000 } from './organization-pr95';
import { Volunteer, VolunteerTeam, VolunteerTeamMembership, VolunteerTeamType } from './entities';
import { VolunteerTeamsController } from './volunteer-teams/volunteer-teams.controller';
import { VolunteerTeamsService } from './volunteer-teams/volunteer-teams.service';
import {
  readVolunteerListOrganization,
  OrganizationRows,
} from './mailing-lists/volunteer-list-source';
import { projectVolunteerLists } from './mailing-lists/volunteer-list-projection';
import {
  prepareVolunteerMailingRehearsal,
  rehearsalSchema,
} from './mailing-lists/volunteer-mailing-rehearsal';
import {
  VOLUNTEER_MAILING_MUTATION_PUBLISHER,
  VolunteerMailingMutationInterceptor,
} from './mailing-lists/volunteer-mailing-mutation.interceptor';

const [rest, dbPort, username, password, mode] = process.argv.slice(2);
const enabled = mode !== 'disabled';
const probeRoot = new URL(process.env.FIXTURE_PROBE ?? '');
assert.equal(probeRoot.protocol, 'http:');
assert.equal(probeRoot.hostname, '127.0.0.1');
const root = new URL(rest);
assert.equal(root.hostname, '127.0.0.1');
assert.equal(root.protocol, 'http:');
const alias = 'alegria-recette-equipe@lists.alegria.example';
const listId = alias.replace('@', '.');
const owner = 'owner@volunteer.example';
const reader = 'reader@volunteer.example';
process.env.FIXTURE_HTTP_TOKEN = randomUUID();
const pg = process.env.ALEGRIA_REHEARSAL_PG_BIN ? undefined : new PGlite();
const server =
  pg &&
  new PGLiteSocketServer({
    db: pg,
    host: '127.0.0.1',
    port: Number(dbPort),
  });
const entities = [Volunteer, VolunteerTeam, VolunteerTeamMembership, VolunteerTeamType];

let stage = 'start';
async function run() {
  await server?.start();
  stage = 'open-postgres';
  const data = await new DataSource({
    type: 'postgres',
    host: '127.0.0.1',
    port: Number(dbPort),
    database: pg ? 'postgres' : enabled ? 'fixture_enabled' : 'fixture_disabled',
    username: 'postgres',
    entities,
    synchronize: true,
    extra: { max: 1 },
    logging: false,
  }).initialize();
  stage = 'migrate-postgres';
  const query = data.createQueryRunner();
  try {
    await new AddVolunteerOrganization1792100000000().up(query);
  } finally {
    await query.release();
  }
  await data.query(`INSERT INTO public.volunteer_teams (id,name,code,organization_kind,parent_team_id) VALUES
    (100,'Bureau fictif','FIXTURE-COPIL','COPIL',NULL),(101,'Commission fictive','FIXTURE-COMMISSION','COMMISSION',100),
    (102,'Sous-commission fictive','FIXTURE-SOUS-COMMISSION','SUB_COMMISSION',101)`);
  await data.query(
    `INSERT INTO public.volunteers VALUES (101,'Propriétaire','Fictif'),(102,'Membre','Fictif')`,
  );
  await data.query(
    `INSERT INTO public.volunteer_team_memberships (volunteer_id,volunteer_team_id) VALUES (101,102)`,
  );
  const service = new VolunteerTeamsService(
    data.getRepository(VolunteerTeam),
    data.getRepository(VolunteerTeamMembership),
    data.getRepository(Volunteer),
    data.getRepository(VolunteerTeamType),
  );
  const verified = new Map([
    [101, owner],
    [102, reader],
  ]);
  const date = '2027-10-31';
  let failNextProjection = false;
  let authorizedAddresses = true;
  let activePassword = password;
  const openRehearsal = () =>
    prepareVolunteerMailingRehearsal({
      enabled,
      fixtureId: 'pr95-recipe',
      database: data,
      mailman: {
        mode: 'lab',
        endpoint: rest,
        username,
        password: activePassword,
        listDomain: 'lists.alegria.example',
      },
      allowedListAddresses: [alias],
      allowedRecipientAddresses: [owner, reader],
      async readAuthorizedLists(connection) {
        if (failNextProjection) {
          failNextProjection = false;
          throw new Error('synthetic interruption');
        }
        const rows = await connection.query(
          `SELECT id FROM public.volunteer_teams WHERE code='FIXTURE-RECETTE'`,
        );
        assert.ok(Array.isArray(rows) && rows.length === 1);
        const snap = await readVolunteerListOrganization(
          async (sql) => (await connection.query(sql)) as OrganizationRows[],
          {
            date,
            verifiedByVolunteerId: authorizedAddresses ? verified : new Map(),
            preferences: [],
            rules: [
              {
                teamId: rows[0].id,
                address: alias,
                policy: 'team-discussion',
                includeManagersInAudience: true,
                managerTeamId: 102,
                weeklyDigestEnabled: false,
                audience: 'only-team',
              },
            ],
          },
        );
        const result = projectVolunteerLists(snap)[0];
        assert.ok(result.ready);
        return [result.spec];
      },
    });
  stage = 'prepare-rehearsal';
  if (enabled) await data.query(rehearsalSchema);
  let work = openRehearsal();
  const ledger = async () =>
    await data.query(
      `SELECT requested::text, processed::text FROM public.volunteer_mailing_rehearsal`,
    );
  @Module({
    controllers: [VolunteerTeamsController],
    providers: [
      { provide: VolunteerTeamsService, useValue: service },
      VolunteerMailingMutationInterceptor,
      ...(work
        ? [
            {
              provide: VOLUNTEER_MAILING_MUTATION_PUBLISHER,
              useValue: work.publisher,
            },
          ]
        : []),
    ],
  })
  class FixtureModule {}
  stage = 'listen-intranet';
  const app = await NestFactory.create(FixtureModule, { logger: false, abortOnError: false });
  await app.listen(0, '127.0.0.1');
  const base = await app.getUrl();
  async function request(
    method: string,
    path: string,
    expect: number,
    payload?: object,
    authorize = true,
  ) {
    const res = await fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(authorize ? { authorization: `Bearer ${process.env.FIXTURE_HTTP_TOKEN}` } : {}),
      },
      body: payload && JSON.stringify(payload),
    });
    const payloadOut = await res.json();
    assert.equal(res.status, expect, JSON.stringify(payloadOut));
    return payloadOut;
  }
  async function mailman(path: string) {
    const res = await fetch(new URL(path, root), {
      headers: {
        authorization: `Basic ${Buffer.from(username + ':' + activePassword).toString('base64')}`,
      },
      redirect: 'error',
    });
    if (res.status === 404) return null;
    assert.equal(res.status, 200);
    return res.json();
  }
  const roster = async () =>
    (await mailman(`lists/${listId}/roster/member`)).entries
      .map((row: { email: string }) => row.email)
      .sort();
  try {
    stage = 'verify-empty-core';
    assert.equal(await mailman(`lists/${listId}`), null);
    await request(
      'POST',
      '/volunteer-teams',
      401,
      { name: 'Refusée', code: 'FIXTURE-RECETTE' },
      false,
    );
    if (work) assert.deepEqual(await ledger(), []);
    stage = 'create-fixture-team';
    const team = await request('POST', '/volunteer-teams', 201, {
      name: 'Équipe fictive de recette',
      code: 'FIXTURE-RECETTE',
    });
    if (!work) {
      assert.equal(await mailman(`lists/${listId}`), null);
      console.log('OK : fournisseur inactif, base sans registre et aucune liste.');
      return;
    }
    stage = 'persist-first-reconciliation';
    assert.deepEqual(await ledger(), [{ requested: '1', processed: '0' }]);
    assert.equal(await mailman(`lists/${listId}`), null);
    await data.query(`UPDATE public.volunteer_teams
      SET parent_team_id=102, organization_kind='TEAM' WHERE code='FIXTURE-RECETTE'`);
    failNextProjection = true;
    await assert.rejects(work.runOnce(), /synthetic interruption/);
    assert.deepEqual(await ledger(), [{ requested: '1', processed: '0' }]);
    stage = 'replay-after-synthetic-interruption';
    work = openRehearsal();
    assert.ok(work);
    assert.equal(await work.runOnce(), 'processed');
    assert.equal(await work.runOnce(), 'up-to-date');
    assert.deepEqual(await roster(), [owner]);
    stage = 'add-and-remove-fixture-recipient';
    const contact = '/volunteers/102/team-memberships';
    await request('POST', contact, 400, {
      volunteerTeamId: team.id,
      startAt: '2027-11-01',
      endAt: '2027-10-31',
    });
    assert.deepEqual(await ledger(), [{ requested: '1', processed: '1' }]);
    const membership = await request('POST', contact, 201, {
      volunteerTeamId: team.id,
      startAt: date,
    });
    authorizedAddresses = false;
    await assert.rejects(work.runOnce());
    assert.deepEqual(await roster(), [owner]);
    assert.deepEqual(await ledger(), [{ requested: '2', processed: '1' }]);
    authorizedAddresses = true;
    assert.equal(await work.runOnce(), 'processed');
    assert.deepEqual(await roster(), [owner, reader]);
    const probe = await fetch(new URL('?phase=added', probeRoot), { method: 'POST' });
    assert.equal(probe.status, 200, await probe.text());
    await request('DELETE', `${contact}/${membership.id}`, 200);
    assert.equal(await work.runOnce(), 'processed');
    assert.deepEqual(await roster(), [owner]);
    const probeAfter = await fetch(new URL('?phase=removed', probeRoot), { method: 'POST' });
    assert.equal(probeAfter.status, 200, await probeAfter.text());
    await request('DELETE', `${contact}/${membership.id}`, 404);
    assert.deepEqual(await ledger(), [{ requested: '3', processed: '3' }]);
    const restart = await fetch(new URL('?phase=restart', probeRoot), { method: 'POST' });
    assert.equal(restart.status, 200, await restart.text());
    assert.deepEqual(await roster(), [owner]);
    const rebuild = await fetch(new URL('?phase=rebuild', probeRoot), { method: 'POST' });
    assert.equal(rebuild.status, 200);
    activePassword = await rebuild.text();
    const rebuilt = openRehearsal();
    assert.ok(rebuilt);
    assert.equal(await mailman(`lists/${listId}`), null);
    assert.equal(await rebuilt.runOnce(), 'up-to-date');
    await rebuilt.recoverAtStartup();
    assert.deepEqual(await roster(), [owner]);
    assert.equal(await rebuilt.runOnce(), 'up-to-date');
    assert.deepEqual(await ledger(), [{ requested: '4', processed: '4' }]);
    console.log(
      'Durable replay, absence of proof blocks partial roster, restart preserves state, blank Core rebuilds from the intranet without replaying historical mail.',
    );
  } finally {
    await app.close();
    await data.destroy();
  }
}
run()
  .catch((err) => {
    console.error(`Fixture checkpoint: failed at ${stage}`);
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await server?.stop();
    await pg?.close();
  });
