// Read-only contract for the future trusted /preview dispatcher. No network access,
// credential reads, provisioning, or workflow registration. Its caller must supply
// fresh GitHub API records and protected, fail-closed operator inputs.
const repoId = 1311217815;
const repoName = 'manudss/intranet-allegria-2027';
const ownerId = 'tea-dagn51gu01pc738kbmgg';
const environmentId = 'evm-dbhn6u8ae00c73e74u8g';
const projectId = 'noisy-wind-48690750';
const templateId = 'br-winter-river-b2h8ysln';
const trustedRoles = new Set(['admin', 'maintain', 'write']);
const sha = /^[a-f0-9]{40}$/;
const validPrNumber = (value) => Number.isInteger(value) && value >= 1 && value <= 999999;
const isAlegria = (repo) => repo?.id === repoId && repo?.full_name === repoName;
const skip = (reason) => ({ action: 'skip', reason });

export function planNeonAuthPrPreview({ event, pull, gates = {}, permission } = {}) {
  if (!isAlegria(event?.repository) || !isAlegria(pull?.base?.repo) || !isAlegria(pull?.head?.repo) ||
      pull.base.ref !== 'main' || !validPrNumber(pull.number) || event.prNumber !== pull.number) {
    return skip('wrong-repository-pr-or-base');
  }
  const number = pull.number;
  const resources = {
    render: { ownerId, environmentId, name: `al-pr${number}-neon-api`, plan: 'free', runtime: 'image' },
    neon: { projectId, templateId, name: `preview/neon-auth-pr-${number}` },
  };
  // Both event/session and fresh API state must agree. Cleanup is independent of
  // rollout switches, release head, credentials delivery and free-capacity gates.
  if (event.type === 'pull_request_target' && event.action === 'closed' || event.type === 'closed-sweep') {
    return pull.state === 'closed' ? { action: 'reconcile-closed', number, resources } : skip('pr-not-closed');
  }
  const isComment = event.type === 'issue_comment' && event.action === 'created' &&
    typeof event.body === 'string' && /^\/preview(?:[ \r\n]|$)/.test(event.body);
  const isManual = event.type === 'workflow_dispatch';
  if (!isComment && !isManual) return skip('not-an-explicit-preview-request');
  // Bind the loaded permission record to the triggering actor, not the workflow
  // identity or an author association on the PR/comment.
  if (!Number.isSafeInteger(event.actorId) || event.actorId <= 0 || permission?.actorId !== event.actorId ||
      !trustedRoles.has(permission.roleName)) return skip('actor-not-authorized');
  if (pull.state !== 'open' || !sha.test(pull.head?.sha ?? '') || gates.allowedHeadSha !== pull.head.sha) {
    return skip('pr-head-not-approved');
  }
  if (gates.enabled !== true || gates.privateDeliveryReady !== true || gates.freeCapacityVerified !== true) {
    return skip('rollout-gate-not-ready');
  }
  // Passing out of planning is not permission to mutate. Revalidate the plan
  // before reserved-service and exact-child checks in the future executor.
  return { action: 'reconcile-open', number, headSha: pull.head.sha, resources };
}
