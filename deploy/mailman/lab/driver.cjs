// Test data only. Invoked by verify.py with loopback and a temporary Mailman.
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { MailmanCore } = require(join(process.argv[2], 'mailman-core.js'));
const [action, port, username, password] = process.argv.slice(3);
const core = new MailmanCore({
  mode: 'lab',
  endpoint: `http://127.0.0.1:${port}/3.1/`,
  username,
  password,
  listDomain: 'lists.alegria.example',
});
const spec = {
  address: 'alegria-fixture@lists.alegria.example',
  displayName: 'Fixture Alegria',
  policy: 'moderated-broadcast',
  weeklyDigestEnabled: true,
  recipients: [
    { email: 'owner@volunteer.example', delivery: 'regular' },
    { email: 'digest@volunteer.example', delivery: 'plaintext_digests' },
    { email: 'reader@volunteer.example', delivery: 'regular' },
  ],
  managers: ['owner@volunteer.example'],
};
const empty = { create: false, added: 0, removed: 0, updated: 0 };

(async () => {
  if (action === 'init') {
    assert.deepEqual(await core.preview(spec), { ...empty, create: true, added: 5 });
    await core.reconcileIsolated(spec);
    assert.deepEqual(await core.preview(spec), empty);
  } else if (action === 'remove') {
    const revised = { ...spec, recipients: spec.recipients.slice(0, 2) };
    assert.deepEqual(await core.preview(revised), { ...empty, removed: 1 });
    await core.reconcileIsolated(revised);
    assert.deepEqual(await core.preview(revised), empty);
  } else if (action === 'seed') {
    const { volunteerMailingLabSeed } = require(
      join(process.argv[2], 'volunteer-mailing-lab-seed.js'),
    );
    const { projectVolunteerLists } = require(
      join(process.argv[2], 'volunteer-list-projection.js'),
    );
    const { accounts, snapshot } = volunteerMailingLabSeed();
    assert.equal(accounts.length, 5);
    const { PGlite } = require('@electric-sql/pglite');
    const { readVolunteerListOrganization } = require(
      join(process.argv[2], 'volunteer-list-source.js'),
    );
    const database = new PGlite(); // No connection string or existing database can be passed to this seed.
    let lists;
    try {
      await database.exec(`
        CREATE TABLE users(id integer PRIMARY KEY, email text NOT NULL UNIQUE, display_name text NOT NULL);
        CREATE TABLE volunteers(id integer PRIMARY KEY, user_id integer NOT NULL REFERENCES users(id));
        CREATE TABLE volunteer_teams(id integer PRIMARY KEY, name text NOT NULL, organization_kind text NOT NULL,
          parent_team_id integer REFERENCES volunteer_teams(id), "isActive" boolean NOT NULL);
        CREATE TABLE volunteer_team_memberships(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          volunteer_id integer NOT NULL REFERENCES volunteers(id), volunteer_team_id integer NOT NULL REFERENCES volunteer_teams(id),
          "startAt" date, "endAt" date);
      `);
      await database.transaction(async (tx) => {
        for (const account of accounts) {
          assert.ok(account.email.endsWith('.example'));
          await tx.query('INSERT INTO users VALUES ($1,$2,$3)', [
            account.id,
            account.email,
            account.name,
          ]);
          await tx.query('INSERT INTO volunteers VALUES ($1,$1)', [account.id]);
        }
        for (const node of snapshot.teams) {
          await tx.query('INSERT INTO volunteer_teams VALUES ($1,$2,$3,$4,$5)', [
            node.id,
            node.name,
            node.organizationKind,
            node.parentTeamId,
            node.isActive,
          ]);
        }
        for (const assignment of snapshot.assignments) {
          await tx.query(
            'INSERT INTO volunteer_team_memberships (volunteer_id,volunteer_team_id,"startAt","endAt") VALUES ($1,$2,$3,$4)',
            [
              assignment.volunteerId,
              assignment.volunteerTeamId,
              assignment.startAt,
              assignment.endAt,
            ],
          );
        }
      });
      const fixtureAccounts = await database.query(
        'SELECT v.id, u.email FROM volunteers v JOIN users u ON u.id=v.user_id ORDER BY v.id',
      );
      assert.equal(fixtureAccounts.rows.length, 5);
      const persisted = await readVolunteerListOrganization(
        async (sql) => (await database.query(sql)).rows,
        {
          date: snapshot.date,
          rules: snapshot.rules,
          preferences: snapshot.preferences,
          dayOfDirectAssignments: snapshot.dayOfDirectAssignments,
          verifiedByVolunteerId: new Map(
            fixtureAccounts.rows.map((account) => [account.id, account.email]),
          ),
        },
      );
      lists = projectVolunteerLists(persisted);
    } finally {
      await database.close();
    }
    assert.equal(lists.length, 5);
    for (const list of lists) {
      assert.equal(list.ready, true);
      assert.equal((await core.preview(list.spec)).create, true);
      await core.reconcileIsolated(list.spec);
      assert.deepEqual(await core.preview(list.spec), empty);
    }
  } else {
    throw new Error('Unknown lab action');
  }
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
