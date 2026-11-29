#!/usr/bin/env node
// Trusted workflow only. Gives a PR Neon branch its OWN password for the owner role, so the
// connection string handed to the PR preview is not the production password inherited through
// preview/main. Roles are per branch in Neon: the reset only affects the given branch.
//
// The password is rotated ONLY when the branch still shares its parent's password (a branch that has
// just been created). A branch that already has its own password keeps it: rotating it on every run
// made the running preview instance fail ("password authentication failed") from the reset until the
// new image was deployed, about ten minutes of HTTP 500 for people testing.
// Any doubt (parent unknown, a reveal that fails) falls back to the rotation: the security property
// (never hand out the inherited password) wins over availability.
// Env: NEON_API_KEY, NEON_PROJECT_ID, NEON_BRANCH_ID, NEON_DB_URL, NEON_DB_URL_DIRECT (from create-branch-action).
// Prints GitHub step outputs db_url / db_url_pooled (masked in logs) and `rotated=true|false`.
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const API = 'https://console.neon.tech/api/v2';

export async function resolvePassword({ apiKey, projectId, branchId, role, fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const headers = { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' };
  const base = `${API}/projects/${encodeURIComponent(projectId)}/branches`;
  const reveal = async (id) => {
    const r = await fetchImpl(`${base}/${id}/roles/${encodeURIComponent(role)}/reveal_password`, { headers });
    if (!r.ok) return null;
    return (await r.json()).password ?? null;
  };
  const rotate = async () => {
    // Right after branch creation Neon answers 423 (operations in progress): retry for up to ~2 min.
    let res;
    for (let i = 0; i < 24; i++) {
      res = await fetchImpl(`${base}/${branchId}/roles/${encodeURIComponent(role)}/reset_password`, { method: 'POST', headers });
      if (res.status !== 423 && res.status !== 409) break;
      await sleep(5000);
    }
    if (!res.ok) throw new Error(`reset_password failed: ${res.status}`);
    const password = (await res.json()).role?.password;
    if (!password) throw new Error('no password returned');
    return { password, rotated: true };
  };
  try {
    const b = await fetchImpl(`${base}/${branchId}`, { headers });
    const parentId = b.ok ? (await b.json()).branch?.parent_id : null;
    if (parentId && /^br-[a-z0-9-]+$/.test(parentId)) {
      const [own, inherited] = [await reveal(branchId), await reveal(parentId)];
      if (own && inherited && own !== inherited) return { password: own, rotated: false };
    }
  } catch {
    // fall through to the rotation
  }
  return rotate();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const e = process.env;
  for (const k of ['NEON_API_KEY', 'NEON_PROJECT_ID', 'NEON_BRANCH_ID', 'NEON_DB_URL', 'NEON_DB_URL_DIRECT'])
    if (!e[k]) throw new Error(`${k} missing`);
  if (!/^br-[a-z0-9-]+$/.test(e.NEON_BRANCH_ID)) throw new Error('branch id rejected');
  const role = decodeURIComponent(new URL(e.NEON_DB_URL_DIRECT).username);
  const { password, rotated } = await resolvePassword({ apiKey: e.NEON_API_KEY, projectId: e.NEON_PROJECT_ID, branchId: e.NEON_BRANCH_ID, role });
  console.log(`::add-mask::${password}`);
  console.log(rotated ? 'Password rotated (new branch, it shared its parent password).' : 'Existing branch password kept (no rotation, the running preview keeps its connections).');
  const withPw = (raw) => { const x = new URL(raw); x.password = password; return x.toString(); };
  appendFileSync(e.GITHUB_OUTPUT, `db_url=${withPw(e.NEON_DB_URL_DIRECT)}\ndb_url_pooled=${withPw(e.NEON_DB_URL)}\nrotated=${rotated}\n`);
}
