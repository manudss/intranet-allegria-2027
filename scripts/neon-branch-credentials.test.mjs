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
  assert.deepEqual(await resolvePassword(args(api({ resets }))), { password: 'own', rotated: false });
  assert.equal(resets.length, 0);
});
test('new branch sharing its parent password: rotated', async () => {
  const resets = [];
  assert.deepEqual(await resolvePassword(args(api({ pwBranch: 'same', pwParent: 'same', resets }))), { password: 'rotated-pw', rotated: true });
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
