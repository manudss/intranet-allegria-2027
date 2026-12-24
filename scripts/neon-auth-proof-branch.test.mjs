import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proofBranch } from './neon-auth-proof-branch.mjs';

const env = {
  GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'manudss/intranet-allegria-2027',
  GITHUB_REF: 'refs/heads/feat/neon-managed-auth', GITHUB_RUN_ID: '142', GITHUB_RUN_ATTEMPT: '2',
  NEON_PROJECT_ID: 'project-example', NEON_API_KEY: 'fixture-only',
};
const path = '/api/v2/projects/project-example';
const template = 'br-winter-river-b2h8ysln';
const child = { id: 'br-proof-only', name: 'preview/neon-auth-proof-14200002', project_id: 'project-example', parent_id: template, default: false, protected: false, expires_at: '2026-12-23T20:00:00Z' };
function fake({ count = 5, plan = 'free', projectPlan = 'UNKNOWN', parentName = 'preview/template', current = [],
  compute = 1000, egress = 1000, orgId = 'org-example', organizations = [{ id: 'org-example', plan }] } = {}) {
  const writes = [];
  let branches = current;
  const json = (value) => new Response(JSON.stringify(value));
  return { writes, fetcher: async (url, opts) => {
    assert.equal(url.origin, 'https://console.neon.tech');
    if (opts.method === 'GET') {
      if (url.pathname === `${path}/branches/count`) return json({ count });
      if (url.pathname === `${path}/branches/${template}`) return json({ branch: { id: template, name: parentName, project_id: 'project-example', default: false } });
      if (url.pathname === `${path}/branches`) return json({ branches });
      if (url.pathname === path) return json({ project: { id: 'project-example', org_id: orgId, owner: { subscription_type: projectPlan }, compute_time_seconds: compute, data_transfer_bytes: egress } });
      if (url.pathname === '/api/v2/users/me/organizations') return json({ organizations });
      throw Error('Unexpected mock read.');
    }
    writes.push({ method: opts.method, pathname: url.pathname, body: JSON.parse(opts.body ?? 'null') });
    if (opts.method === 'POST') return json({ branch: child, operations: [] });
    if (opts.method === 'DELETE') {
      branches = [];
      return new Response(null, { status: 204 });
    }
    throw Error('Unexpected mock call.');
  } };
}

test('never creates with a different parent, at the Free quota or without a matching Free organization', async () => {
  for (const api of [fake({ parentName: 'preview/main' }), fake({ count: 10 }), fake({ plan: 'scale', projectPlan: 'free_v3' }),
    fake({ compute: 95 * 3600 + 1 }), fake({ egress: 4_500_000_001 }),
    fake({ organizations: [{ id: 'org-not-this-project', plan: 'free' }], projectPlan: 'free_v3' }),
    fake({ organizations: [{ id: 'org-example', plan: 'free' }, { id: 'org-example', plan: 'free' }] })]) {
    await assert.rejects(proofBranch('create', env, api));
    assert.deepEqual(api.writes, []);
  }
});

test('creates one time-limited read/write child from the exact source', async () => {
  const api = fake();
  const id = await proofBranch('create', env, { ...api, now: () => Date.parse('2026-12-23T19:00:00Z'), onCreate: (args) => assert.deepEqual(args, { id: child.id, proofId: '14200002', expires: child.expires_at }) });
  assert.equal(id, child.id);
  assert.equal(api.writes.length, 1);
  assert.equal(api.writes[0].body.branch.parent_id, template);
  assert.equal(api.writes[0].body.branch.name, child.name);
  assert.ok(api.writes[0].body.branch.expires_at);
  assert.deepEqual(api.writes[0].body.endpoints, [{ type: 'read_write', autoscaling_limit_min_cu: 0.25, autoscaling_limit_max_cu: 0.25 }]);
});

test('cleans up only an exact, positively verified child and verifies its absence', async () => {
  const wrong = fake({ current: [{ ...child, parent_id: 'br-persistent' }] });
  await assert.rejects(proofBranch('cleanup', env, wrong));
  assert.deepEqual(wrong.writes, []);
  const right = fake({ current: [child] });
  await proofBranch('cleanup', { ...env, PROOF_CREATED_BRANCH_ID: child.id }, right);
  assert.deepEqual(right.writes, [{ method: 'DELETE', pathname: `${path}/branches/${child.id}`, body: null }]);
});

test('a suite preflight is read-only and refuses another branch or project', async () => {
  const suite = { ...env, GITHUB_REF: 'refs/heads/feat/alegria-tools-proof-runner', NEON_TEAM_PROOF_APPLY: 'isolated-fiction-only', NEON_PROJECT_ID: 'noisy-wind-48690750' };
  const root = '/api/v2/projects/noisy-wind-48690750';
  const requested = [];
  const fetcher = async (url, opts) => {
    assert.equal(opts.method, 'GET');
    requested.push(url.pathname);
    if (url.pathname === `${root}/branches`) {
      assert.equal(url.searchParams.get('search'), 'preview/neon-tools-proof-14200002');
      return Response.json({ branches: [] });
    }
    if (url.pathname === root) return Response.json({ project: { id: suite.NEON_PROJECT_ID, owner: { subscription_type: 'free' }, compute_time_seconds: 500, data_transfer_bytes: 1000 } });
    if (url.pathname === `${root}/branches/count`) return Response.json({ count: 6 });
    if (url.pathname === `${root}/branches/${template}`) return Response.json({ branch: { id: template, name: 'preview/template', project_id: suite.NEON_PROJECT_ID, default: false } });
    throw Error('unexpected path');
  };
  await proofBranch('preflight', suite, { fetcher });
  assert.equal(requested.length, 4);
  requested.length = 0;
  await assert.rejects(proofBranch('preflight', { ...suite, NEON_PROJECT_ID: 'other-project' }, { fetcher }));
  await assert.rejects(proofBranch('preflight', { ...suite, GITHUB_REF: env.GITHUB_REF }, { fetcher }));
  assert.equal(requested.length, 0);
});
