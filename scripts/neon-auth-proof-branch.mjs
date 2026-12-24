#!/usr/bin/env node
// Creates or disposes of exactly one short-lived child for a GitHub Actions proof.
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { SUITE_PROOF_REF } from './suite-proof-target.mjs';

const templateId = 'br-winter-river-b2h8ysln';
const idPattern = /^br-[a-z0-9-]{1,59}$/;

export async function proofBranch(mode, e, { fetcher = fetch, onCreate = () => {}, now = Date.now } = {}) {
  const projectId = e.NEON_PROJECT_ID ?? '';
  const run = e.GITHUB_RUN_ID ?? '';
  const attempt = e.GITHUB_RUN_ATTEMPT ?? '';
  const suite = e.NEON_TEAM_PROOF_APPLY === 'isolated-fiction-only' &&
    e.GITHUB_REF === SUITE_PROOF_REF && projectId === 'noisy-wind-48690750';
  if (e.GITHUB_ACTIONS !== 'true' || e.GITHUB_REPOSITORY !== 'manudss/intranet-allegria-2027' ||
      (!suite && (e.GITHUB_REF !== 'refs/heads/feat/neon-managed-auth' || e.NEON_TEAM_PROOF_APPLY)) ||
      !/^[1-9][0-9]{0,18}$/.test(run) || !/^[1-9][0-9]{0,4}$/.test(attempt) ||
      !/^[a-z0-9-]{1,60}$/.test(projectId) || !e.NEON_API_KEY || !['preflight', 'create', 'cleanup'].includes(mode)) {
    throw new Error('Refusing any non-pilot branch, repository or workflow attempt.');
  }
  const proofId = `${run}${attempt.padStart(5, '0')}`;
  const path = `/api/v2/projects/${projectId}`;
  const name = `preview/neon-${suite ? 'tools' : 'auth'}-proof-${proofId}`;
  const api = async (method, target, body) => {
    const response = await fetcher(new URL(target, 'https://console.neon.tech'), {
      method, redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { authorization: `Bearer ${e.NEON_API_KEY}`, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) throw new Error(`Neon ${method} ${target.split('?')[0]}: HTTP ${response.status}.`);
    return response.status === 204 ? {} : response.json();
  };
  const validate = (child) => {
    if (!idPattern.test(child?.id ?? '') || child.project_id !== projectId || child.parent_id !== templateId ||
        child.name !== name || child.protected !== false || child.default !== false) {
      throw new Error('Refusing a child unless its exact run name, source template and project are verified.');
    }
    return child;
  };
  const { branches: matches } = await api('GET', `${path}/branches?search=${encodeURIComponent(name)}`);
  const exact = matches.filter((child) => child.name === name);
  if (exact.length > 1) throw new Error('Duplicate preview proof branch names. No changes made.');
  if (mode === 'cleanup') {
    if (!exact.length) return null;
    const child = validate(exact[0]);
    if (e.PROOF_CREATED_BRANCH_ID && e.PROOF_CREATED_BRANCH_ID !== child.id) throw new Error('Proof branch ID mismatch on cleanup.');
    await api('DELETE', `${path}/branches/${child.id}`);
    const after = await api('GET', `${path}/branches?search=${encodeURIComponent(name)}`);
    if (after.branches.some((branch) => branch.id === child.id)) throw new Error('The disposable branch is still listed after deletion.');
    return child.id;
  }
  if (exact.length) throw new Error('Existing proof branch, no changes made.');
  const [{ project }, { branch: parent }, { count }] = await Promise.all([
    api('GET', path), api('GET', `${path}/branches/${templateId}`), api('GET', `${path}/branches/count`),
  ]);
  if (project.id !== projectId || parent.id !== templateId || parent.project_id !== projectId || parent.name !== 'preview/template' || parent.default !== false) {
    throw new Error('Refusing missing or mismatched fictional preview/template.');
  }
  let plan = project.owner?.subscription_type;
  if (project.org_id) {
    if (!/^[a-z0-9-]{1,60}$/.test(project.org_id)) throw new Error('Invalid Neon project organization ID.');
    // The caller-scoped endpoint is documented to also support project-scoped API keys.
    const { organizations } = await api('GET', '/api/v2/users/me/organizations');
    const org = organizations.filter(({ id }) => id === project.org_id);
    if (org.length !== 1) throw new Error('Could not verify the billing plan of this exact Neon project organization.');
    plan = org[0].plan;
  }
  if (!['free', 'free_v2', 'free_v3'].includes(plan) || !Number.isInteger(count) || count >= 10 ||
    !Number.isFinite(project.compute_time_seconds) || project.compute_time_seconds > 95 * 3600 ||
    !Number.isFinite(project.data_transfer_bytes) || project.data_transfer_bytes > 4_500_000_000) {
    throw new Error('Neon Free allowance or headroom not verified. No live proof resources created.');
  }
  if (mode === 'preflight') return null;
  const hosted = suite || e.NEON_AUTH_HOSTED_PILOT === 'true';
  const expires = new Date(now() + (hosted ? 240 : 60) * 60 * 1000).toISOString();
  const payload = await api('POST', `${path}/branches`, {
    branch: { parent_id: templateId, name, expires_at: expires, protected: false },
    endpoints: [{ type: 'read_write', autoscaling_limit_min_cu: 0.25, autoscaling_limit_max_cu: 0.25 }],
  });
  const child = validate(payload.branch);
  if (!Number.isFinite(Date.parse(child.expires_at)) || Math.abs(Date.parse(child.expires_at) - Date.parse(expires)) > 60_000) {
    throw new Error('Expected automatic branch expiration not confirmed. Cleanup required before continuing.');
  }
  await onCreate({ id: child.id, proofId, expires: child.expires_at });
  for (const operation of payload.operations ?? []) {
    if (!/^[a-f0-9-]{36}$/.test(operation.id)) throw new Error('Unexpected Neon operation ID.');
    let status = operation.status;
    for (let i = 0; status !== 'finished' && i < 20; i++) {
      if (!['scheduling', 'running'].includes(status)) throw new Error(`Neon branch provisioning ended: ${status}.`);
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      ({ operation: { status } } = await api('GET', `${path}/operations/${operation.id}`));
    }
    if (status !== 'finished') throw new Error('Neon branch provisioning did not finish.');
  }
  return child.id;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv[2];
  const id = await proofBranch(mode, process.env, { onCreate: async ({ id, proofId, expires }) => {
    appendFileSync(process.env.GITHUB_OUTPUT, `id=${id}\nproof_id=${proofId}\nexpires_at=${expires}\n`);
  } });
  if (mode === 'preflight') console.log('Neon Free limits and exact preview template verified; no writes.');
  else if (mode === 'create') console.log('Verified and created one automatically expiring child of preview/template within Neon Free allowances.');
  else console.log(id ? 'Deleted and verified absence of this run’s disposable child.' : 'No branch for this run exists.');
}
