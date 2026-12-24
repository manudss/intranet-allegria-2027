import assert from 'node:assert/strict';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { AddVolunteerOrganization1792100000000 } from '../apps/api/src/database/migrations/1792100000000-AddVolunteerOrganization.ts';
import {
  checkNeonTarget,
  importOrganization,
  validateOrganization,
} from './import-volunteer-organization.mjs';

const hier = [
  { code: 'CHAMPS', name: 'Les champs', kind: 'SUB_COMMISSION', parentCode: 'JARDIN' },
  { code: 'JARDIN', name: 'Jardinage fictif', kind: 'COMMISSION', parentCode: 'BUREAU' },
  { code: 'BUREAU', name: 'Bureau fictif', kind: 'COPIL', parentCode: null },
  { code: 'IRRIGATION', name: 'Irrigation', kind: 'TEAM', parentCode: 'CHAMPS' },
];

async function setup(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`CREATE TABLE volunteer_teams (
    id serial PRIMARY KEY, code varchar(80) UNIQUE NOT NULL, name varchar(150) NOT NULL,
    "isActive" boolean NOT NULL DEFAULT true, type_id int, description text);
    CREATE TABLE volunteer_team_memberships (volunteer_team_id int REFERENCES volunteer_teams(id));
    INSERT INTO volunteer_teams(code, name, type_id, description) VALUES ('A_GARDER', 'Équipe déjà en place', 9, 'Ne pas écraser');
    INSERT INTO volunteer_team_memberships VALUES (1);`);
  // Exécute le DDL de la vraie migration, pas une copie du schéma dans le test.
  const migration = new AddVolunteerOrganization1792100000000();
  await migration.up({ query: (...args) => db.query(...args) });
  return db;
}
const target = { host: 'mock', database: 'fixture', branch: 'br-fixture' };

function changeEntry(code, part) {
  return hier.map((n) => (n.code === code ? { ...n, ...part } : n));
}

test('valide les liens, le niveau et les doublons dans le manifeste', () => {
  assert.deepEqual(
    validateOrganization(hier).map(({ code }) => code),
    ['BUREAU', 'JARDIN', 'CHAMPS', 'IRRIGATION'],
  );
  assert.throws(
    () => validateOrganization(changeEntry('CHAMPS', { parentCode: 'IRRIGATION' })),
    /Parent incompatible/,
  );
  assert.throws(
    () => validateOrganization(changeEntry('CHAMPS', { owner: 'identité non échangée' })),
    /Nœud invalide/,
  );
  assert.throws(() => validateOrganization([...hier, { ...hier[0] }]), /Code dupliqué/);
  assert.throws(
    () => validateOrganization([...hier, { ...hier[0], code: 'AUTRE', name: 'Les chàmps' }]),
    /Libellés équivalents/,
  );
});

test('migre sans modifier les données, simule sans écrire, applique une seule fois et préserve les membres', async (t) => {
  const db = await setup(t);
  const { rows: initial } = await db.query('SELECT * FROM volunteer_teams');
  const init = initial[0];
  assert.equal(init.organization_kind, null);
  assert.equal(init.parent_team_id, null);
  const preview = await importOrganization(db, hier, { target });
  assert.equal(preview.applied, false);
  assert.equal(preview.create, 4);
  assert.deepEqual((await db.query('SELECT * FROM volunteer_teams')).rows, initial);
  await assert.rejects(
    importOrganization(db, hier, {
      target: { ...target, branch: 'br-other' },
      reviewedFingerprint: preview.fingerprint,
    }),
    /Plan différent/,
  );
  assert.deepEqual((await db.query('SELECT * FROM volunteer_teams')).rows, initial);
  await importOrganization(db, hier, { target, reviewedFingerprint: preview.fingerprint });
  const again = await importOrganization(db, hier, { target });
  assert.equal(again.create, 0);
  await importOrganization(db, hier, { target, reviewedFingerprint: again.fingerprint });
  assert.equal((await db.query('SELECT * FROM volunteer_teams')).rows.length, 5);
  assert.deepEqual((await db.query('SELECT * FROM volunteer_teams WHERE id=1')).rows, initial);
  assert.deepEqual((await db.query('SELECT * FROM volunteer_team_memberships')).rows, [
    { volunteer_team_id: 1 },
  ]);
  const {
    rows: [link],
  } = await db.query(
    'SELECT p.code AS parent FROM volunteer_teams t JOIN volunteer_teams p ON p.id=t.parent_team_id WHERE t.code=$1',
    ['CHAMPS'],
  );
  assert.equal(link.parent, 'JARDIN');
  await assert.rejects(
    db.query('DELETE FROM volunteer_teams WHERE code=$1', ['JARDIN']),
    /foreign key/,
  );
  await assert.rejects(
    db.query(
      "INSERT INTO volunteer_teams(code,name,organization_kind) VALUES ('OTHER', 'Other', 'COPIL')",
    ),
    /unique/,
  );
  await assert.rejects(
    db.query("UPDATE volunteer_teams SET parent_team_id=id WHERE code='CHAMPS'"),
    /check constraint/,
  );
});

test('refuse la collision par code ou libellé sans insérer même le COPIL', async (t) => {
  const db = await setup(t);
  const preview = await importOrganization(db, hier, { target });
  for (const [code, name, expected] of [
    ['UNRELATED', 'Jardinage fictíf', /rapprocher manuellement/],
    ['CHAMPS', 'Équipe différente', /équipe existante différente/i],
  ]) {
    await db.query('INSERT INTO volunteer_teams(code,name) VALUES ($1,$2)', [code, name]);
    await assert.rejects(
      importOrganization(db, hier, { target, reviewedFingerprint: preview.fingerprint }),
      expected,
    );
    assert.deepEqual(
      (await db.query('SELECT id FROM volunteer_teams WHERE organization_kind IS NOT NULL')).rows,
      [],
    );
    await db.query('DELETE FROM volunteer_teams WHERE code=$1', [code]);
  }
});

test('n’écrit rien si une des insertions échoue', async (t) => {
  const db = await setup(t);
  const preview = await importOrganization(db, hier, { target });
  await db.exec("ALTER TABLE volunteer_teams ADD CHECK (code <> 'CHAMPS')");
  await assert.rejects(
    importOrganization(db, hier, { target, reviewedFingerprint: preview.fingerprint }),
  );
  assert.deepEqual(
    (await db.query('SELECT id FROM volunteer_teams WHERE organization_kind IS NOT NULL')).rows,
    [],
  );
});

test('exige un endpoint Neon direct, le TLS vérifié et la bonne branche', async () => {
  const expected = {
    host: 'ep-sample.example.neon.tech',
    database: 'fixture',
    branch: 'br-fixture',
  };
  const connection = `postgresql://fake:fake@${expected.host}/fixture?sslmode=verify-full`;
  let connected = 0;
  const db = {
    connect: async () => {
      connected += 1;
    },
    connection: { stream: { encrypted: true, authorized: true } },
    query: async () => ({
      rows: [{ database: 'fixture', endpoint: 'ep-sample', branch: 'br-fixture' }],
    }),
  };
  await assert.rejects(
    checkNeonTarget(db, connection.replace('verify-full', 'require'), expected),
    /cible Neon/,
  );
  await assert.rejects(
    checkNeonTarget(db, connection.replace('ep-sample.', 'ep-sample-pooler.'), expected),
    /cible Neon/,
  );
  assert.equal(connected, 0);
  await assert.rejects(
    checkNeonTarget(db, connection, { ...expected, branch: 'br-else' }),
    /Identité/,
  );
  db.connection.stream.authorized = false;
  await assert.rejects(checkNeonTarget(db, connection, expected), /TLS non vérifié/);
  db.connection.stream.authorized = true;
  await checkNeonTarget(db, connection, expected);
});
