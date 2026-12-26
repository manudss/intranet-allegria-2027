import { randomBytes } from 'node:crypto';
import { httpsUrl } from '../policy.mjs';

const txn = '__Host-alegria-mailpit-flow';
const sid = '__Host-alegria-mailpit';
const id = () => randomBytes(32).toString('base64url');
const cookie = (key, value, ttl) => `${key}=${value}; Path=/; Max-Age=${ttl}; Secure; HttpOnly; SameSite=Lax`;
const read = (header, key) => {
  const entries = (header ?? '').split(';').map(s => s.trim()).filter(s => s.startsWith(`${key}=`));
  const value = entries.length === 1 ? entries[0].slice(key.length + 1) : '';
  return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
};
const html = '<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mailpit | Alegria</title><main><h1>Boîte de test Alegria</h1><p><a href="/oauth2/start">Se connecter avec Alegria</a></p></main></html>';

/** Single-process gate for the isolated adapter. Not a shared production session store. */
export function createMailpitGate({ origin, client, authorize, now = Date.now }) {
  const base = httpsUrl(origin);
  if (base.origin !== origin || !client || typeof authorize !== 'function') throw new Error('Invalid gate configuration');
  const pending = new Map(), sessions = new Map();
  const prune = (map) => { for (const [key, record] of map) if (record.deadline <= now()) map.delete(key); };
  function add(map, entry) {
    prune(map);
    if (map.size >= 256) return null;
    const key = id(); map.set(key, entry); return key;
  }
  return async (req, res) => {
    const send = (status, body = '', headers = {}) => {
      res.writeHead(status, { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
        'Content-Type': 'text/plain; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'", ...headers });
      res.end(body);
    };
    try {
      if (req.headers.host !== base.host || !req.url?.startsWith('/') || req.url.startsWith('//')) return send(400);
      const url = new URL(req.url, base);
      if (url.origin !== origin) return send(400);
      const cookies = req.headers.cookie;
      if (req.method === 'GET' && url.pathname === '/oauth2/signin') return send(200, html, { 'Content-Type': 'text/html; charset=utf-8' });
      if (req.method === 'GET' && url.pathname === '/oauth2/start') {
        pending.delete(read(cookies, txn));
        const { tx, url: redirect } = await client.start();
        const key = add(pending, tx);
        return key ? send(303, '', { Location: redirect.href, 'Set-Cookie': cookie(txn, key, 180) }) : send(503);
      }
      if (req.method === 'GET' && url.pathname === '/oauth2/callback') {
        prune(pending);
        const key = read(cookies, txn);
        const tx = pending.get(key);
        if (!tx) return send(401);
        pending.delete(key);
        const identity = await client.finish(url, tx);
        if (!await authorize(identity)) return send(403, '', { 'Set-Cookie': cookie(txn, '', 0) });
        sessions.delete(read(cookies, sid));
        const session = add(sessions, { identity, deadline: now() + 900000 });
        return session ? send(303, '', { Location: '/', 'Set-Cookie': [cookie(txn, '', 0), cookie(sid, session, 900)] }) : send(503);
      }
      if (req.method === 'GET' && url.pathname === '/internal/authorize') {
        prune(sessions);
        const current = sessions.get(read(cookies, sid));
        if (!current) return send(401);
        return send(await authorize(current.identity) ? 204 : 403);
      }
      if (req.method === 'POST' && url.pathname === '/oauth2/signout') {
        if (req.headers.origin !== origin) return send(403);
        sessions.delete(read(cookies, sid));
        return send(204, '', { 'Set-Cookie': cookie(sid, '', 0) });
      }
      return send(404);
    } catch { return send(403); }
  };
}
