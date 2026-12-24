import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planToolsProof } from './plan-neon-tools-proof.mjs';

const run = '42';
const origin = 'https://al-ts-42-api.onrender.com';
const child = 'br-fixture-child';
test('plans one proposed client per verified private callback, with distinct resource and consent', () => {
  const p = planToolsProof(origin, run, child);
  assert.equal(p.readOnlyPlan, true);
  assert.equal(p.verify.exactName, 'preview/neon-tools-proof-42');
  assert.equal(p.configure.body.login_page, `${origin}/api/sso/team/login`);
  assert.deepEqual(p.configure.body.mcp, { resource: '' });
  assert.deepEqual(p.clients.map(x => x.tool), ['nextcloud', 'jitsi', 'mailpit']);
  for (const c of p.clients) {
    assert.equal(c.body.type, 'confidential');
    assert.equal(c.body.skip_consent, false);
    assert.deepEqual(c.requestedScopes, ['openid']);
    const parsed = new URL(c.body.redirect_uris[0]);
    assert.equal(parsed.pathname, '/auth/callback');
    assert.ok(parsed.hostname.endsWith('.suite-rehearsal.invalid'));
    assert.deepEqual(c.body.resources, [`${parsed.origin}/`]);
  }
});
test('refuses shared, wrong-run, mail and template targets without network calls', () => {
  for (const args of [
    [origin, '43', child], ['https://intranet.alegria2027.fr', run, child],
    [origin, run, 'br-muddy-unit-b2qd1ucv'], [origin, run, 'br-winter-river-b2h8ysln'],
  ]) assert.throws(() => planToolsProof(...args));
});
