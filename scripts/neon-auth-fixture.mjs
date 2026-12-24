// CI-only provider contract double. Never used or packaged by the application.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

const origin = 'http://localhost:3000';
const cookieName = '__Secure-neon-auth.session_token';
const users = new Map([[process.env.NEON_AUTH_SERVICE_EMAIL, {
  id: randomUUID(), email: process.env.NEON_AUTH_SERVICE_EMAIL,
  password: process.env.NEON_AUTH_SERVICE_PASSWORD, admin: true,
}]]);
if (process.env.NODE_ENV !== 'test' || !process.env.NEON_AUTH_SERVICE_EMAIL || !process.env.NEON_AUTH_SERVICE_PASSWORD) {
  throw new Error('CI fixture configuration required.');
}
const sessions = new Map();
const visible = (user) => ({ id: user.id, email: user.email });
createServer(async (req, res) => {
  const send = (status, data, headers) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(JSON.stringify(data));
  };
  if (req.url === '/health') return send(200, {});
  if (req.headers.origin !== origin) return send(403, {});
  const path = req.url.replace('/allegria_auth_preview/auth/', '');
  const session = req.headers.cookie?.split('=')[1];
  const user = sessions.get(session);
  if (path === 'get-session?disableCookieCache=true' && req.method === 'GET') {
    return send(200, user ? { user: visible(user), session: { userId: user.id } } : null);
  }
  if (req.method !== 'POST') return send(404, {});
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw || '{}');
  if (path === 'sign-in/email') {
    const identity = users.get(body.email);
    if (!identity || identity.banned || identity.password !== body.password) return send(401, {});
    const value = randomUUID();
    sessions.set(value, identity);
    return send(200, { user: visible(identity) }, { 'set-cookie': `${cookieName}=${value}; Secure; HttpOnly; Path=/; SameSite=None` });
  }
  if (path === 'sign-out') {
    sessions.delete(session);
    return send(200, { success: true });
  }
  if (!user?.admin) return send(403, {});
  if (path === 'admin/create-user') {
    if (users.has(body.email)) return send(409, { code: 'USER_ALREADY_EXISTS' });
    const created = { id: randomUUID(), email: body.email, password: body.password };
    users.set(created.email, created);
    return send(200, { user: visible(created) });
  }
  const target = [...users.values()].find((item) => item.id === body.userId);
  if (!target) return send(404, {});
  if (path === 'admin/ban-user') target.banned = true;
  else if (path === 'admin/unban-user') target.banned = false;
  else if (path === 'admin/set-user-password') target.password = body.newPassword;
  else if (path === 'admin/revoke-user-sessions') {
    for (const [key, item] of sessions) if (item === target) sessions.delete(key);
  } else return send(404, {});
  send(200, { success: true });
}).listen(18729, '127.0.0.1');
