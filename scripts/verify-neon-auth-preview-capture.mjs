import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const projectId = 'noisy-wind-48690750';
const parentId = 'br-winter-river-b2h8ysln';
const workspaceId = 'tea-dbppb5d9fdbs73f1fqf0';
const smtpHost = 'mailpit.alegria2027.fr';
const smtpSender = 'auth-preview@test.alegria2027.fr';
const maxAgeMs = 10 * 60_000;
const maxLifetimeMs = 240 * 60_000;
const minRemainingMs = 15 * 60_000;
const exactKeys = (o, keys) => o && typeof o === 'object' && !Array.isArray(o) &&
  Object.keys(o).length === keys.length && keys.every(k => Object.hasOwn(o, k));
const canonicalTime = v => typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(v) ? Date.parse(v) : NaN;
const sameInstant = (a, b) => Number.isFinite(canonicalTime(a)) && canonicalTime(a) === canonicalTime(b);
const fail = () => { throw Error('Capture readiness refused: wrong target, stale review, or required settings not confirmed.'); };

// The verifier never reads the Neon email provider endpoint. Only non-secret
// console observations are admitted, before a separately approved deployment.
export function verifyPreviewCapture(scope, review, { now = Date.now() } = {}) {
  if (!exactKeys(scope, ['projectId', 'parentId', 'branchId', 'branchName', 'defaultBranch', 'protectedBranch', 'expiresAt', 'endpointId',
    'sourceSha', 'image', 'renderWorkspaceId', 'renderServiceId', 'origin', 'runtime', 'plan'])) fail();
  if (!exactKeys(review, ['branchId', 'branchName', 'issuer', 'expiresAt', 'trustedOrigins', 'allowLocalhost', 'sender', 'smtpHost', 'smtpPort',
    'customSmtp', 'webhooksEnabled', 'passwordSignIn', 'passwordSignUp', 'resetRevokesSessions', 'magicEnabled', 'magicNewRegistration', 'magicMinutes', 'observedAt'])) fail();
  if (scope.projectId !== projectId || scope.parentId !== parentId || scope.renderWorkspaceId !== workspaceId ||
      scope.defaultBranch !== false || scope.protectedBranch !== false || !/^br-[a-z0-9-]{1,59}$/.test(scope.branchId ?? '') || scope.branchId === parentId ||
      typeof scope.branchName !== 'string' || !/^ep-[a-z0-9-]{1,59}$/.test(scope.endpointId ?? '') ||
      !/^srv-[a-z0-9]{1,100}$/.test(scope.renderServiceId ?? '') || !/^[a-f0-9]{40}$/.test(scope.sourceSha ?? '') ||
      !/^ghcr\.io\/manudss\/intranet-allegria-2027@sha256:[a-f0-9]{64}$/.test(scope.image ?? '') ||
      scope.runtime !== 'image' || scope.plan !== 'free') fail();
  const suffix = /^preview\/neon-auth-proof-([1-9][0-9]{0,18})([0-9]{5})$/.exec(scope.branchName);
  if (!suffix || Number(suffix[2]) < 1 || !new RegExp(`^https://al-na-${suffix[1]}${suffix[2]}-api(?:-[a-z0-9]+)?\\.onrender\\.com$`).test(scope.origin ?? '')) fail();
  const expires = canonicalTime(scope.expiresAt);
  const checked = canonicalTime(review.observedAt);
  if (!Number.isFinite(now) || !Number.isFinite(expires) || !Number.isFinite(checked) || checked > now || now - checked > maxAgeMs ||
      expires - now < minRemainingMs || expires - now > maxLifetimeMs || !sameInstant(review.expiresAt, scope.expiresAt) ||
      review.branchId !== scope.branchId || review.branchName !== scope.branchName) fail();
  const issuer = new RegExp(`^https://${scope.endpointId}\\.neonauth(?:\\.c-[0-9]+)?\\.[a-z0-9-]+\\.[a-z0-9-]+\\.neon\\.tech/allegria_auth_preview/auth/?$`);
  if (!issuer.test(review.issuer ?? '') || !Array.isArray(review.trustedOrigins) || review.trustedOrigins.length !== 1 ||
      review.trustedOrigins[0] !== scope.origin || review.allowLocalhost !== false || review.webhooksEnabled !== false ||
      review.customSmtp !== true || review.smtpHost !== smtpHost || review.smtpPort !== 465 || review.sender !== smtpSender ||
      review.passwordSignIn !== true || review.passwordSignUp !== false || review.resetRevokesSessions !== true ||
      review.magicEnabled !== true || review.magicMinutes !== 5 || review.magicNewRegistration !== false) fail();
  return Object.freeze({ scope: 'fictional-preview-capture-reviewed', mode: 'capture', projectId, branchId: scope.branchId, origin: scope.origin,
    issuer: review.issuer.replace(/\/$/, ''), approvedSha: scope.sourceSha, image: scope.image, renderWorkspaceId: workspaceId,
    renderServiceId: scope.renderServiceId, expiresAt: new Date(expires).toISOString(), observedAt: new Date(checked).toISOString() });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 4) fail();
    const [scope, review] = process.argv.slice(2).map(file => JSON.parse(readFileSync(file, 'utf8')));
    process.stdout.write(`${JSON.stringify(verifyPreviewCapture(scope, review))}\n`);
  } catch {
    console.error('Capture readiness refused. No settings changed.');
    process.exitCode = 1;
  }
}
