import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolvePassword } from './neon-branch-credentials.mjs';

const json = (o, status = 200) => ({ ok: status < 300, status, json: async () => o });
function api({ parent = 'br-parent-1', pwBranch = 'own', pwParent = 'inherited', revealFails = false, resets = [] }) {
  return async (url, init = {}) => {
    if (init.method === 'POST') { resets.push(url); return json({ role: { password: 'rotated-pw' } }); }
    if (url.endsWith('/branches/br-pr-1')) return json({ branch: { parent_id: parent } });
    if (url.includes('/reveal_password')) {
      if (revealFails) return json({}, 500);
      return json({ password: url.includes('br-pr-1') ? pwBranch : pwParent });
    }
    throw new Error('unexpected ' + url);
  };
}
const args = (fetchImpl) => ({ apiKey: 'k', projectId: 'p', branchId: 'br-pr-1', role: 'neondb_owner', fetchImpl, sleep: async () => {} });

test('branch already has its own password: kept, no rotation', async () => {
  const resets = [];
  assert.deepEqual(await resolvePassword(args(api({ resets }))), { password: 'own', rotated: false, reusable: true, reason: 'branch already has its own password' });
  assert.equal(resets.length, 0);
});
test('new branch sharing its parent password: rotated', async () => {
  const resets = [];
  const r = await resolvePassword(args(api({ pwBranch: 'same', pwParent: 'same', resets })));
  assert.equal(r.password, 'rotated-pw');
  assert.match(r.reason, /shares its parent/);
  assert.equal(resets.length, 1);
});
test('doubt (reveal fails, no parent): falls back to the rotation, never the inherited password', async () => {
  const a = []; assert.equal((await resolvePassword(args(api({ revealFails: true, resets: a })))).rotated, true);
  const b = []; assert.equal((await resolvePassword(args(api({ parent: null, resets: b })))).rotated, true);
});
test('reset answers 423 twice then succeeds', async () => {
  let n = 0;
  const f = async (url, init = {}) => {
    if (init.method === 'POST') return ++n < 3 ? json({}, 423) : json({ role: { password: 'rotated-pw' } });
    return json({ branch: {} });
  };
  assert.equal((await resolvePassword(args(f))).password, 'rotated-pw');
  assert.equal(n, 3);
});

test('412 (passwords not stored): rotation with an explicit reason, never silent', async () => {
  const f = async (url, init = {}) => {
    if (init.method === 'POST') return json({ role: { password: 'rotated-pw' } });
    if (url.includes('reveal_password')) return json({}, 412);
    return json({ branch: { parent_id: 'br-parent-1' } });
  };
  const r = await resolvePassword(args(f));
  assert.equal(r.rotated, true);
  assert.match(r.reason, /412.*disabled/);
});
test('200 without a password field is treated as a doubt', async () => {
  const f = async (url, init = {}) => {
    if (init.method === 'POST') return json({ role: { password: 'rotated-pw' } });
    if (url.includes('reveal_password')) return json({});
    return json({ branch: { parent_id: 'br-parent-1' } });
  };
  assert.match((await resolvePassword(args(f))).reason, /without a password field/);
});
test('--check mode never rotates and returns no password', async () => {
  const resets = [];
  const ok = await resolvePassword({ ...args(api({ resets })), checkOnly: true });
  assert.deepEqual([ok.reusable, ok.password], [true, null]);
  const no = await resolvePassword({ ...args(api({ pwBranch: 'same', pwParent: 'same', resets })), checkOnly: true });
  assert.deepEqual([no.reusable, no.rotated], [false, false]);
  assert.equal(resets.length, 0);
});
