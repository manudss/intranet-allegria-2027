import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// This gate is a hold, not a cutover. Deliberate deployment of the new identity
// model needs a different reviewed release workflow and target attestation.
export const managedIdentityMarkers = [
  'apps/api/src/app/core/auth/neon-auth.ts',
  'apps/api/src/app/core/auth/magic-mail-attempt.ts',
  'apps/api/src/database/migrations/1792100000000-NeonManagedIdentity.ts',
];
const fullSha = /^[0-9a-f]{40}$/;

export function checkPersistentDelivery({ dir, expectedSha, git = execFileSync }) {
  if (typeof dir !== 'string' || !dir || !fullSha.test(expectedSha ?? '')) throw Error('A checked-out, exact release SHA is required.');
  const run = (args) => git('git', ['-C', resolve(dir), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const actual = run(['rev-parse', '--verify', 'HEAD^{commit}']).trim();
  if (actual !== expectedSha) throw Error('Checkout differs from the exact release SHA.');
  const entries = run(['ls-tree', '--full-tree', '-rz', '--name-only', actual, '--', ...managedIdentityMarkers]);
  const matches = entries.split('\0').filter(Boolean);
  if (matches.some(path => !managedIdentityMarkers.includes(path))) throw Error('Unexpected tree readback.');
  return { sha: actual, allowed: matches.length === 0 };
}

function main(e) {
  if (!e.GITHUB_OUTPUT) throw Error('Workflow output is required.');
  const result = checkPersistentDelivery({ dir: e.DELIVERY_SOURCE_DIR, expectedSha: e.DELIVERY_SOURCE_SHA });
  appendFileSync(e.GITHUB_OUTPUT, `allowed=${result.allowed}\nsha=${result.sha}\n`);
  if (!result.allowed) console.log('Managed identity release held. No persistent target is authorized.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(process.env); }
  catch { console.error('Persistent delivery refused: exact source could not be verified.'); process.exitCode = 1; }
}
