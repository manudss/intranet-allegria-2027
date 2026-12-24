import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { checkPersistentDelivery, managedIdentityMarkers } from './alegria-persistent-delivery-gate.mjs';

function repoFor(t, files = []) {
  const dir = mkdtempSync(join(tmpdir(), 'alegria-release-tree-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-q');
  for (const file of ['README.md', ...files]) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), 'fixture\n');
  }
  git('add', '.');
  git('-c', 'user.email=fixture@example.test', '-c', 'user.name=Test', 'commit', '-qm', 'release fixture');
  return { dir, expectedSha: git('rev-parse', 'HEAD') };
}

test('exact legacy tree stays eligible; the unrelated shared timestamp does not block it', t => {
  const fixture = repoFor(t, ['apps/api/src/database/migrations/1792100000000-AddVolunteerOrganization.ts']);
  assert.deepEqual(checkPersistentDelivery(fixture), { sha: fixture.expectedSha, allowed: true });
});

for (const marker of managedIdentityMarkers) test(`held before any effect: ${marker}`, t => {
  const fixture = repoFor(t, [marker]);
  assert.deepEqual(checkPersistentDelivery(fixture), { sha: fixture.expectedSha, allowed: false });
});

test('missing, nonexact or unreadable Git state fails closed', t => {
  const fixture = repoFor(t);
  for (const expectedSha of ['main', fixture.expectedSha.slice(0, 8), 'a'.repeat(40), undefined]) {
    assert.throws(() => checkPersistentDelivery({ ...fixture, expectedSha }));
  }
  assert.throws(() => checkPersistentDelivery({ ...fixture, git: () => { throw new Error('no Git readback'); } }));
});

const wf = name => readFileSync(new URL(`../.github/workflows/${name}.yml`, import.meta.url), 'utf8');
const installedFiles = [
  '.github/workflows/ci.yml', '.github/workflows/neon-db.yml', '.github/workflows/oracle-demo-deploy.yml',
  '.github/workflows/pr-previews.yml', '.github/workflows/preproduction-deploy.yml', '.github/workflows/prod-deploy.yml',
  '.github/workflows/prod-image.yml', '.github/workflows/alegria-persistent-delivery-gate.yml',
  '.github/workflows/alegria-delivery-gate-checks.yml', 'scripts/alegria-persistent-delivery-gate.mjs',
  'scripts/alegria-persistent-delivery-gate.test.mjs', 'docs/alegria-persistent-delivery-gate.md',
];

test('guard-only installation does not trigger CI-to-preprod, prod image, demo, shared template or preview sweep', () => {
  for (const name of ['ci', 'prod-image', 'oracle-demo-deploy', 'neon-db', 'pr-previews']) {
    const ignored = wf(name).split('    paths-ignore:\n')[1].match(/^(?:      - '[^']+'\n)+/)[0];
    for (const file of installedFiles) assert.ok(ignored.includes(`'${file}'`), `${name}: missing ${file}`);
  }
});

test('all persistent workflow paths depend on trusted gate; guard itself has no delivery capability', () => {
  const cases = ['prod-image', 'prod-deploy', 'preproduction-deploy', 'oracle-demo-deploy', 'neon-db'];
  for (const key of cases) {
    const source = wf(key);
    assert.match(source, /delivery-gate:\n[\s\S]*?uses: \.\/\.github\/workflows\/alegria-persistent-delivery-gate.yml/);
    assert.match(source, /needs: delivery-gate\n    if: needs\.delivery-gate\.outputs\.allowed == 'true'/);
    assert.match(source, /ref: \$\{\{ needs\.delivery-gate\.outputs\.sha \}\}/);
  }
  assert.match(wf('prod-deploy'), /github\.event\.workflow_run\.head_sha == github\.sha/);
  assert.match(wf('prod-deploy'), /needs: \[delivery-gate, migrate\]/);
  assert.match(wf('preproduction-deploy'), /needs: \[delivery-gate, build\]/);
  assert.match(wf('oracle-demo-deploy'), /needs: \[delivery-gate, image\]/);
  const gate = wf('alegria-persistent-delivery-gate');
  assert.match(gate, /on:\n  workflow_call:/);
  assert.match(gate, /github\.ref == 'refs\/heads\/main'/);
  assert.match(gate, /node control\/scripts\/alegria-persistent-delivery-gate.mjs/);
  assert.doesNotMatch(gate, /secrets\.|packages:\s*write|workflow_dispatch|npm ci|docker\//);
});
