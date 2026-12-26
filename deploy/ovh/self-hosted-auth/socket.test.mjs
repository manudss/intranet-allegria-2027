import { randomBytes } from 'node:crypto';
import { request } from 'node:http';
import assert from 'node:assert/strict';
import { lstat, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { appOrigin, basePath, cookieName, createAuth, requestHandler } from './auth.mjs';
import { listenPrivateAuth } from './socket.mjs';

const hex = (bytes) => randomBytes(bytes).toString('hex');
test('serves the reviewed provider contract only over Unix socket and independently stops', async () => {
  const dir = await mkdtemp('/tmp/alegria-auth-socket-');
  const socket = join(dir, 'auth.sock');
  const db = new DatabaseSync(':memory:');
  let stop;
  const call = (method, path, body, cookie) => new Promise((resolve, reject) => {
    const req = request({socketPath: socket, method, path: `${basePath}/${path}`,
      headers: {origin: appOrigin, ...(body ? {'content-type': 'application/json'} : {}), ...(cookie ? {cookie} : {})}}, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString()}));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
  try {
    const auth = createAuth(db, hex(48));
    await (await auth.$context).runMigrations();
    stop = await listenPrivateAuth(socket, requestHandler(auth));
    const st = await lstat(socket);
    assert.ok(st.isSocket());
    assert.equal(st.mode & 0o777, 0o660);
    const email = 'verified@example.test', password = hex(24);
    const body = {email, name: 'Private fixture', password, data: {emailVerified: true}};
    assert.equal((await call('POST', 'sign-up/email', body)).status, 404);
    const {user} = await auth.api.createUser({body});
    const signIn = await call('POST', 'sign-in/email', {email, password});
    assert.equal(signIn.status, 200);
    const cookie = signIn.headers['set-cookie'].find(s => s.startsWith(`${cookieName}=`)).split(';')[0];
    const fresh = await call('GET', 'get-session?disableCookieCache=true', null, cookie);
    assert.equal(fresh.status, 200);
    assert.equal(JSON.parse(fresh.text).user.id, user.id);
    const active = stop;
    stop = null;
    await active();
    await assert.rejects(() => call('GET', 'get-session?disableCookieCache=true', null, cookie), {code: 'ENOENT'});
  } finally {
    if (stop) await stop();
    db.close();
    await rm(dir, {recursive: true, force: true});
  }
});
