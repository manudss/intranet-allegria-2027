import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planNeonAuthPrPreview as plan } from './plan-neon-auth-pr-preview.mjs';

const repo = { id: 1311217815, full_name: 'manudss/intranet-allegria-2027' };
const sha = 'a'.repeat(40);
const perm = { actorId: 23, roleName: 'write' };
const gates = { enabled: true, privateDeliveryReady: true, freeCapacityVerified: true, allowedHeadSha: sha };
const pr = { number: 42, head: { sha, repo }, base: { ref: 'main', repo }, state: 'open' };
const event = { type: 'issue_comment', action: 'created', body: '/preview', actorId: 23, repository: repo, prNumber: 42 };
const ctx = { event, pull: pr, permission: perm, gates };

test('an authorized explicit request plans only a free first-workspace service and dedicated child', () => {
  assert.deepEqual(plan(ctx), { action: 'reconcile-open', number: 42, headSha: sha, resources: {
    render: { name: 'al-pr42-neon-api', ownerId: 'tea-dagn51gu01pc738kbmgg', environmentId: 'evm-dbhn6u8ae00c73e74u8g', plan: 'free', runtime: 'image' },
    neon: { name: 'preview/neon-auth-pr-42', projectId: 'noisy-wind-48690750', templateId: 'br-winter-river-b2h8ysln' },
  } });
  assert.equal(plan({ ...ctx, event: { ...event, type: 'workflow_dispatch', body: undefined } }).action, 'reconcile-open');
});

test('ignores unrelated events, command variants, forks, changed or unrelated PRs, and prod target', () => {
  for (const candidate of [
    { ...ctx, event: { ...event, body: '/preview2' } },
    { ...ctx, event: { ...event, body: '/preview-extra' } },
    { ...ctx, event: { ...event, action: 'edited' } },
    { ...ctx, event: { ...event, type: 'push' } },
    { ...ctx, event: { ...event, prNumber: 43 } },
    { ...ctx, event: { ...event, repository: { ...repo, id: 4 } } },
    { ...ctx, pull: { ...pr, head: { ...pr.head, repo: { ...repo, id: 4 } } } },
    { ...ctx, pull: { ...pr, base: { ...pr.base, ref: 'prod' } } },
    { ...ctx, pull: { ...pr, head: { ...pr.head, sha: 'b'.repeat(40) } } },
    { ...ctx, pull: { ...pr, state: 'closed' } },
  ]) assert.equal(plan(candidate).action, 'skip');
});

test('requires fresh authorized actor and every explicit rollout condition', () => {
  for (const permission of [undefined, { ...perm, actorId: 24 }, { ...perm, roleName: 'read' }]) {
    assert.equal(plan({ ...ctx, permission }).reason, 'actor-not-authorized');
  }
  for (const key of ['enabled', 'privateDeliveryReady', 'freeCapacityVerified']) {
    assert.equal(plan({ ...ctx, gates: { ...gates, [key]: undefined } }).reason, 'rollout-gate-not-ready');
  }
  assert.equal(plan({ ...ctx, gates: { ...gates, allowedHeadSha: undefined } }).reason, 'pr-head-not-approved');
});

test('paired close reconciliation survives gate revocation but never plans to close a reopened PR', () => {
  for (const type of ['pull_request_target', 'closed-sweep']) {
    const close = { ...event, type, action: 'closed' };
    assert.equal(plan({ event: close, pull: pr }).reason, 'pr-not-closed');
    const result = plan({ event: close, pull: { ...pr, state: 'closed' } });
    assert.equal(result.action, 'reconcile-closed');
    assert.equal(result.resources.render.name, 'al-pr42-neon-api');
    assert.equal(result.resources.neon.name, 'preview/neon-auth-pr-42');
  }
});
