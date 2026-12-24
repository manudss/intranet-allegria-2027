import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { checkAccess, issueJitsiOrganizerToken } from './client.mjs';

const locales = Object.freeze({
  mailpit: { badge: 'MESSAGERIE DE TEST', title: 'Mails de test', detail: 'Consultez les messages capturés lors des essais Alegria. L’accès est réservé aux membres autorisés.' },
  cloud: { badge: 'ESPACE COLLABORATIF', title: 'Fichiers et wiki', detail: 'Retrouvez les documents de travail et le wiki de votre équipe.' },
  visio: { badge: 'VISIOCONFÉRENCE', title: 'Ouvrir un salon', detail: 'Connectez-vous avec votre compte équipe pour ouvrir un salon de réunion.' },
});
const logo = readFileSync(new URL('../brand/logo-alegria.png', import.meta.url));
const browserHeaders = Object.freeze({
  'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
  'Content-Security-Policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; style-src 'self'; img-src 'self'; form-action 'self'",
});
const css = `:root{font:16px/1.5 system-ui,sans-serif;color:#282028;background:#fff8fa}*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:1.25rem}main{width:min(100%,34rem);padding:clamp(1.5rem,5vw,3.25rem);background:#fff;border:1px solid #f0d4dd;border-top:5px solid #d52f57;border-radius:1.5rem;box-shadow:0 12px 44px #57183112}img{width:9rem;height:auto;display:block;margin:0 0 1.6rem}.tag{font-size:.75rem;font-weight:800;letter-spacing:.11em;color:#902342;display:flex;align-items:center;gap:.55rem}.tag:before{content:"";width:.65rem;height:.65rem;border-radius:100%;background:#f5a623}h1{margin:.35rem 0;font-size:clamp(1.9rem,7vw,2.6rem);line-height:1.1;letter-spacing:-.035em}p{margin:1rem 0 1.4rem;color:#534553}.cta{display:inline-block;background:#d52f57;color:#fff;padding:.75rem 1.1rem;border-radius:.55rem;text-decoration:none;font-weight:700}.cta:hover{background:#bf294e}.cta:focus-visible{outline:3px solid #222;outline-offset:4px}.cta[aria-disabled=true]{background:#f9e4e9;color:#68203a}.meta{padding-top:1rem;border-top:1px solid #f0d4dd;font-size:.84rem;margin:1.75rem 0 0}`;
const transactionCookie = '__Host-alegria-txn';
const sessionCookie = '__Host-alegria-suite';
const cookie = (key, id, maxAge) => `${key}=${id}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Lax`;
const mintId = () => randomBytes(32).toString('base64url');
const safeId = /^[a-zA-Z0-9_-]{43}$/;

function getCookie(header, key) {
  if (typeof header !== 'string') return null;
  const found = header.split(';').map((pair) => pair.trim()).filter((pair) => pair.startsWith(`${key}=`));
  if (found.length !== 1) return null;
  const value = found[0].slice(key.length + 1);
  return safeId.test(value) ? value : null;
}

function page(tool, preview) {
  const m = locales[tool];
  const action = preview ? '<span class="cta" aria-disabled="true">Se connecter avec Alegria</span>' : '<a class="cta" href="/auth/signin">Se connecter avec Alegria</a>';
  const caption = preview ? 'Aperçu de la page d’accès. La connexion n’est pas activée ici.' : 'Utilisez votre compte équipe Alegria. Les comptes famille ne donnent pas accès à cet outil.';
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${m.title} · Alegria 2027</title><link rel="stylesheet" href="/auth/theme.css"></head><body><main><img src="/auth/logo.png" alt="Alegria 2027"><div class="tag">${m.badge}</div><h1>${m.title}</h1><p>${m.detail}</p>${action}<p class="meta">${caption}</p></main></body></html>`;
}

function send(res, status, body = '', extra = {}) {
  res.writeHead(status, { ...browserHeaders, 'Content-Type': 'text/plain; charset=utf-8', ...extra });
  res.end(body);
}

/** Process-local state for isolated tests only. A process restart logs out the fixture users. */
export function createGate({ origin, tool, oidcClient, authorizeStaff, jitsi, preview = false, privateProof = false }) {
  if (!Object.hasOwn(locales, tool)) throw new Error('Unknown tool');
  const base = new URL(origin);
  if (base.origin !== origin || (!preview && base.protocol !== 'https:')) throw new Error('Invalid gate origin');
  if (!preview && (!oidcClient || typeof authorizeStaff !== 'function')) throw new Error('Missing identity or authorization backend');
  const pending = new Map();
  const sessions = new Map();
  const prune = (map) => { for (const [key, entry] of map) if (entry.deadline <= Date.now()) map.delete(key); };
  const store = (map, key, record) => { prune(map); if (map.size >= 256) return false; map.set(key, record); return true; };
  const currentSession = (req) => {
    prune(sessions);
    return sessions.get(getCookie(req.headers.cookie, sessionCookie));
  };
  return async (req, res) => {
    try {
      if (req.headers.host !== base.host || !req.url?.startsWith('/') || req.url.startsWith('//')) return send(res, 400);
      const url = new URL(req.url, base);
      if (url.origin !== base.origin) return send(res, 400);
      if (req.method === 'GET' && url.pathname === '/auth/theme.css') return send(res, 200, css, { 'Content-Type': 'text/css; charset=utf-8' });
      if (req.method === 'GET' && url.pathname === '/auth/logo.png') return send(res, 200, logo, { 'Content-Type': 'image/png' });
      if (req.method === 'GET' && url.pathname === '/auth/') return send(res, 200, page(tool, preview), { 'Content-Type': 'text/html; charset=utf-8' });
      if (preview) {
        if (url.pathname === '/auth/callback') return send(res, 401, 'Callback de répétition joignable. Aucune session valide.');
        return send(res, 404);
      }
      if (req.method === 'GET' && url.pathname === '/auth/signin') {
        const prior = getCookie(req.headers.cookie, transactionCookie);
        if (prior) pending.delete(prior);
        const transactionId = mintId();
        const { url: target, transaction } = await oidcClient.start();
        if (!store(pending, transactionId, transaction)) return send(res, 503, 'Accès temporairement indisponible.');
        return send(res, 303, '', { Location: target.href, 'Set-Cookie': cookie(transactionCookie, transactionId, 180) });
      }
      if (req.method === 'GET' && url.pathname === '/auth/callback') {
        prune(pending);
        const id = getCookie(req.headers.cookie, transactionCookie);
        const tx = pending.get(id);
        if (!tx) return send(res, 401, 'Connexion expirée.');
        pending.delete(id);
        const principal = await oidcClient.finish(url, tx);
        if (!await checkAccess({ principal, tool, authorizeStaff })) return send(res, 403, 'Accès refusé.');
        const old = getCookie(req.headers.cookie, sessionCookie);
        if (old) sessions.delete(old);
        const sessionId = mintId();
        if (!store(sessions, sessionId, { principal, deadline: Date.now() + 15 * 60_000 })) return send(res, 503);
        const destination = privateProof ? '/auth/probe' : tool === 'visio' ? '/auth/' : '/';
        return send(res, 303, '', { Location: destination, 'Set-Cookie': [cookie(transactionCookie, '', 0), cookie(sessionCookie, sessionId, 900)] });
      }
      if (privateProof && req.method === 'GET' && url.pathname === '/auth/probe') {
        const session = currentSession(req);
        if (!session) return send(res, 401);
        const granted = await checkAccess({ principal: session.principal, tool, authorizeStaff });
        return send(res, granted ? 200 : 403, granted ? 'Accès de répétition accordé.' : 'Accès refusé.');
      }
      if (req.method === 'GET' && url.pathname === '/internal/authorize' && tool !== 'visio') {
        const session = currentSession(req);
        if (!session) return send(res, 401);
        return send(res, await checkAccess({ principal: session.principal, tool, authorizeStaff }) ? 204 : 403);
      }
      if (req.method === 'POST' && url.pathname === '/auth/signout') {
        if (req.headers.origin !== base.origin) return send(res, 403);
        sessions.delete(getCookie(req.headers.cookie, sessionCookie));
        return send(res, 204, '', { 'Set-Cookie': cookie(sessionCookie, '', 0) });
      }
      if (req.method === 'POST' && url.pathname === '/auth/room' && tool === 'visio') {
        if (req.headers.origin !== base.origin || !jitsi) return send(res, 403);
        const session = currentSession(req);
        if (!session) return send(res, 401);
        if (Number(req.headers['content-length'] ?? 0) !== 0 || req.headers['transfer-encoding']) return send(res, 400);
        // The organizer never chooses a pre-existing room name. Use a new random name bound to this server-side session.
        const room = session.room ?? `alegria-${randomBytes(12).toString('hex')}`;
        const jwt = await issueJitsiOrganizerToken({ ...jitsi, principal: session.principal, authorizeStaff, room });
        session.room = room;
        return send(res, 200, JSON.stringify({ jwt, room }), { 'Content-Type': 'application/json; charset=utf-8' });
      }
      return send(res, 404);
    } catch {
      // Never expose provider errors, OAuth codes, bearer tokens, or contact fields.
      return send(res, 403, 'Accès refusé.');
    }
  };
}
