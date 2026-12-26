import assert from 'node:assert/strict';
import { createServer as httpServer, request } from 'node:http';
import { createServer as socketServer, connect } from 'node:net';
import { randomBytes } from 'node:crypto';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { execFileSync, spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMailpitGate } from '../mailpit/gate.mjs';

const [caddy, mailpit] = process.argv.slice(2);
if (!caddy || !mailpit) throw new Error('Provide absolute paths to the isolated Caddy and Mailpit binaries.');
const dir = await mkdtemp(join(tmpdir(), 'alegria-mailpit-smoke-'));
const children = [];
const start = (file, args, env = process.env) => {
  const child = spawn(file, args, { env, stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', s => { if (stderr.length < 8192) stderr += s; });
  child.on('error', e => { stderr += e.message; });
  children.push({ child, stderr: () => stderr });
};
const port = async () => {
  const s = socketServer();
  await new Promise((resolve, reject) => { s.once('error', reject); s.listen(0, '127.0.0.1', resolve); });
  const p = s.address().port;
  await new Promise(resolve => s.close(resolve));
  return p;
};
const awaitReady = async url => {
  for (let i = 0; i < 30; i++) {
    try { const response = await fetch(url, { signal: AbortSignal.timeout(300) }); await response.body?.cancel(); return; } catch { await new Promise(r => setTimeout(r, 100)); }
  }
  throw new Error(`Isolated listener did not start: ${url}`);
};
function handshake(url, cookie) {
  return new Promise((resolve, reject) => {
    const req = request(`${url}/api/events`, { headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13',
      'Sec-WebSocket-Key': randomBytes(16).toString('base64'), Origin: url, ...(cookie ? { cookie } : {}) } });
    req.on('upgrade', (res, socket) => { socket.destroy(); resolve(res.statusCode); });
    req.on('response', res => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
    req.setTimeout(3000, () => req.destroy(new Error('WebSocket timeout')));
    req.end();
  });
}
const smtpGreeting = (p) => new Promise((resolve, reject) => {
  const socket = connect(p, '127.0.0.1');
  socket.once('data', data => { socket.end('QUIT\r\n'); resolve(data.toString()); });
  socket.once('error', reject);
  socket.setTimeout(2000, () => socket.destroy(new Error('SMTP timeout')));
});

let gate;
try {
  const [front, backend, smtp] = await Promise.all([port(), port(), port()]);
  const site = `127.0.0.1:${front}`;
  const edge = `http://${site}`;
  let authorized = true;
  const client = {
    start: async () => ({ tx: { deadline: Date.now() + 30000 }, url: new URL('https://issuer.fixture.invalid/authorize') }),
    finish: async () => ({ issuer: 'https://issuer.fixture.invalid', sub: 'fixture' }),
  };
  gate = httpServer(createMailpitGate({ origin: `https://${site}`, client, authorize: async () => authorized }));
  await new Promise((resolve, reject) => { gate.once('error', reject); gate.listen(0, '127.0.0.1', resolve); });
  const block = await readFile(new URL('../mailpit/Caddyfile.example', import.meta.url), 'utf8');
  const config = join(dir, 'Caddyfile');
  await writeFile(config, '{\n\tadmin off\n\tauto_https off\n}\n' + block);
  const user = 'gateway-fixture'; const password = 'fictional-gateway-only';
  const machine = 'machine-fixture'; const machineKey = 'fictional-machine-only';
  const auth = (name, key) => `Basic ${Buffer.from(`${name}:${key}`).toString('base64')}`;
  const passwd = (name, key) => `${name}:${execFileSync('openssl', ['passwd', '-apr1', '-stdin'], { input: `${key}\n`, encoding: 'utf8' })}`;
  const uiFile = join(dir, 'ui-auth'); const sendFile = join(dir, 'send-auth');
  await writeFile(uiFile, passwd(user, password), { mode: 0o600 });
  await writeFile(sendFile, passwd(machine, machineKey), { mode: 0o600 });
  start(mailpit, ['--listen', `127.0.0.1:${backend}`, '--smtp', `127.0.0.1:${smtp}`, '--database', join(dir, 'mailpit.db'),
    '--ui-auth-file', uiFile, '--send-api-auth-file', sendFile]);
  start(caddy, ['run', '--config', config, '--adapter', 'caddyfile'], { ...process.env,
    XDG_DATA_HOME: dir, XDG_CONFIG_HOME: dir, MAILPIT_BROWSER_HOST: edge, MAILPIT_GATE_UPSTREAM: `127.0.0.1:${gate.address().port}`,
    MAILPIT_BROWSER_UPSTREAM: `127.0.0.1:${backend}`, MAILPIT_BROWSER_UPSTREAM_AUTHORIZATION: auth(user, password) });
  await Promise.all([awaitReady(`${edge}/oauth2/signin`), awaitReady(`http://127.0.0.1:${backend}/`)]);
  const call = (path, headers = {}) => fetch(`${edge}${path}`, { headers, redirect: 'manual' });
  const browser = await call('/', { Accept: 'text/html' });
  assert.equal(browser.status, 303); assert.equal(browser.headers.get('location'), '/oauth2/signin');
  assert.equal((await call('/api/v1/messages')).status, 401);
  assert.equal((await call('/internal/authorize')).status, 404);
  assert.equal(await handshake(edge), 401);
  const flow = (await call('/oauth2/start')).headers.getSetCookie()[0].split(';')[0];
  const done = await call('/oauth2/callback?code=fixture', { cookie: flow });
  assert.equal(done.status, 303);
  const cookie = done.headers.getSetCookie()[1].split(';')[0];
  const home = await call('/', { cookie }); assert.equal(home.status, 200); assert.match(await home.text(), /Mailpit/i);
  const list = await call('/api/v1/messages', { cookie }); assert.equal(list.status, 200); assert.equal((await list.json()).total, 0);
  const blockedSend = await fetch(`${edge}/api/v1/send`, { method: 'POST', headers: { cookie, authorization: auth(machine, machineKey) }, redirect: 'manual' });
  assert.equal(blockedSend.status, 404);
  assert.equal(await handshake(edge, cookie), 101);
  authorized = false;
  assert.equal((await call('/api/v1/messages', { cookie })).status, 403);
  assert.equal(await handshake(edge, cookie), 403);
  assert.match(await smtpGreeting(smtp), /^220 /);
  const direct = `http://127.0.0.1:${backend}`;
  assert.equal((await fetch(`${direct}/api/v1/messages`)).status, 401);
  assert.equal((await fetch(`${direct}/api/v1/messages`, { headers: { authorization: auth(user, password) } })).status, 200);
  const send = await fetch(`${direct}/api/v1/send`, { method: 'POST', headers: { authorization: auth(machine, machineKey), 'Content-Type': 'application/json' },
    body: JSON.stringify({ From: { Email: 'test@fixture.invalid' }, To: [{ Email: 'recipient@fixture.invalid' }], Subject: 'isolated Alegria check', Text: 'fixture only' }) });
  assert.equal(send.status, 200);
  const captured = await fetch(`${direct}/api/v1/messages`, { headers: { authorization: auth(user, password) } });
  assert.equal((await captured.json()).total, 1);
  console.log('Caddy and native Mailpit: browser sign-in, protected HTTP/API/WebSocket, fresh withdrawal and separate loopback SMTP/API OK');
} catch (error) {
  for (const child of children) console.error(child.stderr());
  throw error;
} finally {
  gate?.closeAllConnections();
  gate?.close();
  await Promise.all(children.map(({ child }) => new Promise(resolve => {
    if (child.exitCode !== null || !child.pid) return resolve();
    child.once('close', resolve); child.kill();
  })));
  await rm(dir, { force: true, recursive: true });
}
