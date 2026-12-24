// Live proof for the managed provider's real email contents and one-use links.
// Never logs email text, links, tokens, SMTP details or cookies.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { demoLogin } from './neon-demo-session.mjs';

const { API_URL, NEON_AUTH_BASE_URL, NEON_AUTH_CAPTURE_API_ORIGIN, NEON_AUTH_CAPTURE_API_USERNAME,
  NEON_AUTH_CAPTURE_API_PASSWORD, NEON_AUTH_CAPTURE_SMTP_USERNAME, NEON_AUTH_HOSTED_DEMO_SEED_PASSWORD } = process.env;
if (!/^https:\/\/al-(?:na-[1-9][0-9]{0,23}|pr[1-9][0-9]*(?:-neon)?)-api(?:-[a-z0-9]+)?\.onrender\.com$/.test(API_URL ?? '') ||
    !/^https:\/\/ep-[a-z0-9-]+\.neonauth(?:\.c-[0-9]+)?\.[a-z0-9-]+\.[a-z0-9-]+\.neon\.tech\/allegria_auth_preview\/auth\/?$/.test(NEON_AUTH_BASE_URL ?? '') ||
    NEON_AUTH_CAPTURE_API_ORIGIN !== 'https://mailpit.alegria2027.fr' ||
    !NEON_AUTH_CAPTURE_API_USERNAME || !NEON_AUTH_CAPTURE_API_PASSWORD || !NEON_AUTH_CAPTURE_SMTP_USERNAME ||
    NEON_AUTH_CAPTURE_API_USERNAME === NEON_AUTH_CAPTURE_SMTP_USERNAME ||
    !/^[A-Za-z0-9]{24,128}$/.test(NEON_AUTH_HOSTED_DEMO_SEED_PASSWORD ?? '') || process.env.NEON_AUTH_EMAIL_LINKS_MODE !== 'capture') {
  throw new Error('Verified disposable app, Neon Auth endpoint and separate private capture inputs are required.');
}
const upstream = new URL(NEON_AUTH_BASE_URL);
const authPath = upstream.pathname.replace(/\/$/, '');
const email = 'sante@test.alegria2027.fr';
const sender = 'auth-preview@test.alegria2027.fr';
const search = `/api/v1/search?${new URLSearchParams({ query: `to:${email}`, limit: '30' })}`;
const authCookies = '__Secure-neon-auth.session_token';
const resetCookie = '__Secure-allegria.reset';
const oldPassword = NEON_AUTH_HOSTED_DEMO_SEED_PASSWORD;
const newPassword = randomBytes(32).toString('base64url');
const api = async (path, { data, cookie } = {}) => fetch(`${API_URL}${path}`, {
  method: data ? 'POST' : 'GET', redirect: 'manual', signal: AbortSignal.timeout(10000),
  headers: { ...(data ? { 'content-type': 'application/json', origin: API_URL } : {}), ...(cookie ? { cookie } : {}) },
  body: data ? JSON.stringify(data) : undefined,
});
const capture = async (path) => {
  const message = await fetch(`${NEON_AUTH_CAPTURE_API_ORIGIN}${path}`, {
    headers: { authorization: `Basic ${Buffer.from(`${NEON_AUTH_CAPTURE_API_USERNAME}:${NEON_AUTH_CAPTURE_API_PASSWORD}`).toString('base64')}` },
    redirect: 'error', signal: AbortSignal.timeout(8000),
  });
  if (!message.ok) throw new Error(`Private mail capture HTTP ${message.status}.`);
  return message;
};
function fromApprovedSender(message) {
  return message?.Username === NEON_AUTH_CAPTURE_SMTP_USERNAME && message.From?.Address?.toLowerCase() === sender &&
    Array.isArray(message.To) && message.To.some((recipient) => recipient.Address?.toLowerCase() === email);
}
async function list() {
  const { messages } = await (await capture(search)).json();
  if (!Array.isArray(messages)) throw new Error('Unexpected private mail capture list format.');
  return messages.filter((m) => /^[A-Za-z0-9_-]{10,80}$/.test(m.ID ?? '') && fromApprovedSender(m));
}
function matchLink(text, kind) {
  for (const raw of text.match(/https:\/\/[^\s<>"']+/g) ?? []) {
    let url;
    try { url = new URL(raw.replaceAll('&amp;', '&')); } catch { continue; }
    if (url.origin !== upstream.origin || url.username || url.password || url.hash) continue;
    if ((kind === 'magic' && url.pathname === `${authPath}/magic-link/verify` && url.searchParams.get('token')) ||
        (kind === 'reset' && url.pathname.startsWith(`${authPath}/reset-password/`) && url.pathname.length > authPath.length + 16)) return url;
  }
  return null;
}
async function requestEmail(kind, surface) {
  const before = new Set((await list()).map(({ ID }) => ID));
  const response = await api(kind === 'magic' ? '/api/auth/magic-link/request' : '/api/auth/password-reset/request', { data: { email, surface } });
  assert.equal(response.status, 202, 'Managed email request admission');
  const match = kind === 'magic' ? response.headers.getSetCookie().map((s) => s.split(';', 1)[0]).find((v) =>
    v.startsWith('__Host-allegria.magic-attempt=')) : null;
  if (kind === 'magic' && !match) throw new Error('Alegria did not issue the independent browser proof.');
  const processed = new Set(before);
  for (let i = 0; i < 30; i++) {
    for (const { ID } of await list()) {
      if (processed.has(ID)) continue;
      processed.add(ID);
      const message = await (await capture(`/api/v1/message/${ID}`)).json();
      if (message.ID !== ID || !fromApprovedSender(message)) continue;
      const link = matchLink(`${message.Text ?? ''}\n${message.HTML ?? ''}`, kind);
      if (link) return { link, challengeCookie: match };
    }
    await setTimeout(3000);
  }
  throw new Error(`The expected ${kind} message did not arrive in the private capture.`);
}
async function openProviderLink(link, kind, surface, cookie) {
  const response = await fetch(link, { redirect: 'manual', signal: AbortSignal.timeout(10000) })
    .catch(() => { throw new Error('Unable to open the managed email link.'); });
  if (![301, 302, 303, 307, 308].includes(response.status)) throw new Error(`Unexpected ${kind} email link HTTP ${response.status}.`);
  let next;
  try { next = new URL(response.headers.get('location') ?? '', upstream); } catch { throw new Error('The email redirect could not be parsed.'); }
  const path = `/api/auth/${kind === 'magic' ? 'magic-link' : 'password-reset'}/callback/${surface}`;
  if (next.origin !== API_URL || next.pathname !== path || next.username || next.password || next.hash) throw new Error('The email did not return to the exact disposable preview callback.');
  if (kind === 'magic' && (!/^[A-Za-z0-9_-]{43}$/.test(next.searchParams.get('attempt') ?? '') ||
      !next.searchParams.get('neon_auth_session_verifier')?.startsWith('ml-'))) {
    throw new Error('The managed callback omitted its expected verifier or independent attempt identifier.');
  }
  return api(`${next.pathname}${next.search}`, { cookie });
}
const readCookie = (response, name) => response.headers.getSetCookie().map((s) => s.split(';', 1)[0]).find((s) => s.startsWith(`${name}=`));

for (const path of ['/', search]) {
  const response = await fetch(`${NEON_AUTH_CAPTURE_API_ORIGIN}${path}`, { redirect: 'manual', signal: AbortSignal.timeout(8000) });
  if (response.status !== 401) throw new Error('The mail capture UI and API must reject anonymous access before testing.');
}
const enabled = await api('/api/auth/email-options');
assert.equal(enabled.status, 200);
assert.equal((await enabled.json()).enabled, true, 'Capture delivery flag');
const preResetSession = await demoLogin(API_URL, email, oldPassword);
const magic = await requestEmail('magic', 'mobile');
const callback = await openProviderLink(magic.link, 'magic', 'mobile', magic.challengeCookie);
assert.equal(callback.status, 303);
if (callback.headers.get('location') !== '/m/') throw new Error('Magic sign-in did not return to Jour J.');
const magicSession = readCookie(callback, authCookies);
assert.ok(magicSession, 'Managed magic link returned the normal session');
const me = await api('/api/users/me', { cookie: magicSession });
assert.equal(me.status, 200);
assert.ok((await me.json()).roles.includes('HEALTH'));
// The provider must not return an application session for a spent magic link.
const replay = await fetch(magic.link, { redirect: 'manual', signal: AbortSignal.timeout(10000) })
  .catch(() => { throw new Error('Unable to verify managed link reuse.'); });
const replayLocation = replay.headers.get('location');
if (replayLocation) {
  const replayTo = new URL(replayLocation, upstream);
  assert.ok(!replayTo.searchParams.has('neon_auth_session_verifier'), 'Magic link is single-use');
} else assert.ok(replay.status >= 400, 'Provider rejected the spent magic link');

async function reset(password) {
  const { link } = await requestEmail('reset', 'web');
  const result = await openProviderLink(link, 'reset', 'web');
  if (result.headers.get('location') !== '/login?auth=reset') throw new Error('Managed reset did not return to the reset screen.');
  const context = readCookie(result, resetCookie);
  assert.ok(context, 'Managed reset link yielded a private reset context');
  const completed = await api('/api/auth/password-reset/complete', { data: { newPassword: password }, cookie: context });
  assert.equal(completed.status, 204);
  const replayed = await api('/api/auth/password-reset/complete', { data: { newPassword: password }, cookie: context });
  assert.equal(replayed.status, 400, 'Reset token is single-use');
}
await reset(newPassword);
assert.equal((await api('/api/users/me', { cookie: preResetSession.cookie })).status, 401, 'Reset revoked the earlier password session');
assert.equal((await api('/api/users/me', { cookie: magicSession })).status, 401, 'Reset revoked the earlier magic session');
assert.equal((await api('/api/auth/login', { data: { email, password: oldPassword } })).status, 401, 'Old password is rejected');
const changedSession = await demoLogin(API_URL, email, newPassword);
assert.equal((await api('/api/users/me', { cookie: changedSession.cookie })).status, 200, 'New password works');
await reset(oldPassword);
assert.equal((await api('/api/users/me', { cookie: changedSession.cookie })).status, 401);
await demoLogin(API_URL, email, oldPassword);
console.log('Managed magic link and password reset emails arrived in the private capture. Single use, HEALTH access, new password and revocation verified; seed password restored.');
