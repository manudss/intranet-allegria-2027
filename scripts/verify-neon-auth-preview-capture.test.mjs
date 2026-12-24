import assert from 'node:assert/strict';
import test from 'node:test';
import { captureFixture } from './test-fixtures/neon-auth-preview-capture.mjs';
import { verifyPreviewCapture } from './verify-neon-auth-preview-capture.mjs';

const now = Date.parse('2026-12-24T16:01:00Z');
const iso = ms => new Date(ms).toISOString();
const fixture = () => captureFixture(now);

test('accepts only a complete private check and emits a non-secret exact-target receipt', () => {
  const { scope, review } = fixture();
  const receipt = verifyPreviewCapture(scope, review, { now });
  assert.equal(receipt.mode, 'capture');
  assert.equal(receipt.origin, scope.origin);
  assert.equal(receipt.branchId, scope.branchId);
  assert.equal(receipt.image, scope.image);
  assert.equal(receipt.approvedSha, scope.sourceSha);
  assert.equal(receipt.expiresAt, scope.expiresAt);
  assert.doesNotMatch(JSON.stringify(receipt), /password|username|sender|smtp|mailpit/i);
});

test('scope must be the nondefault fictional child and its exact second-Render free HTTPS preview', () => {
  const { scope, review } = fixture();
  for (const delta of [
    { projectId: 'other' }, { parentId: 'br-another' }, { branchId: 'br-winter-river-b2h8ysln' }, { branchName: 'preview/template' },
    { defaultBranch: true }, { protectedBranch: true }, { endpointId: 'ep-some-other' }, { renderServiceId: 'not-a-service' },
    { renderWorkspaceId: 'tea-different' }, { plan: 'starter' }, { runtime: 'docker' }, { sourceSha: 'main' },
    { origin: 'https://al-na-14300002-api.onrender.com' }, { image: 'ghcr.io/manudss/intranet-allegria-2027:latest' },
  ]) assert.throws(() => verifyPreviewCapture({ ...scope, ...delta }, review, { now }));
});

test('refuses missing, stale or mixed-branch observations; exact real expiry and enough test time are required', () => {
  const { scope, review } = fixture();
  for (const delta of [
    { observedAt: undefined }, { observedAt: iso(now + 1) }, { observedAt: iso(now - 11 * 60_000) }, { expiresAt: iso(now + 240 * 60_000) },
    { branchId: 'br-different' }, { branchName: 'preview/neon-auth-proof-14200001' }, { issuer: review.issuer.replace('ep-fictional', 'ep-other') },
    { issuer: `${review.issuer}?key=fixture` }, { issuer: review.issuer.replace('https://', 'https://fixture@') },
    { trustedOrigins: [] }, { trustedOrigins: [scope.origin, 'https://foreign.example'] }, { allowLocalhost: true },
  ]) assert.throws(() => verifyPreviewCapture(scope, { ...review, ...delta }, { now }));
  for (const expiresAt of [iso(now - 1), iso(now + 2000), iso(now + 241 * 60_000)]) {
    assert.throws(() => verifyPreviewCapture({ ...scope, expiresAt }, { ...review, expiresAt }, { now }));
  }
});

test('Magic Link and reset require Mailpit, closed registration, five minutes, revocation, and no webhooks', () => {
  const { scope, review } = fixture();
  for (const delta of [
    { customSmtp: false }, { smtpHost: 'foreign.example' }, { smtpPort: 587 }, { sender: 'auth@mail.myneon.app' },
    { magicEnabled: false }, { magicNewRegistration: true }, { magicMinutes: '5' }, { magicMinutes: 10 },
    { passwordSignUp: true }, { passwordSignIn: false }, { resetRevokesSessions: false }, { webhooksEnabled: true },
    { smtpPassword: 'DO_NOT_EMIT' }, { smtpUsername: 'DO_NOT_EMIT' }, { emailProvider: { password: 'DO_NOT_EMIT' } },
  ]) assert.throws(() => verifyPreviewCapture(scope, { ...review, ...delta }, { now }), {
    message: 'Capture readiness refused: wrong target, stale review, or required settings not confirmed.',
  });
});
