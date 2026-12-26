import { createServer } from 'node:http';
import { chmod, lstat, unlink } from 'node:fs/promises';
import { appOrigin } from './auth.mjs';

const maxBody = 8192;

export async function listenPrivateAuth(socketPath, handler) {
  if (typeof socketPath !== 'string' || !/^\/[a-zA-Z0-9_/.-]{5,96}\.sock$/.test(socketPath) ||
      socketPath.split('/').some(segment => segment === '.' || segment === '..')) {
    throw new Error('A bounded absolute Unix socket path is required.');
  }
  const srv = createServer({maxHeaderSize: 8192, requestTimeout: 8_000, headersTimeout: 5_000}, async (req, res) => {
    try {
      if (req.headers.origin !== appOrigin || !/^\/api\/auth\/[a-z/-]+(?:\?disableCookieCache=true)?$/.test(req.url ?? '')) {
        res.writeHead(403).end(); return;
      }
      if (!['POST', 'GET'].includes(req.method)) {
        res.writeHead(405).end(); return;
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > maxBody) { res.writeHead(413).end(); return; }
        chunks.push(chunk);
      }
      if (req.method === 'GET' && size) { res.writeHead(400).end(); return; }
      if (req.method === 'POST' && req.headers['content-type'] !== 'application/json') {
        res.writeHead(415).end(); return;
      }
      const reply = await handler(new Request(`${appOrigin}${req.url}`, {
        method: req.method,
        headers: {origin: appOrigin, accept: 'application/json',
          ...(req.method === 'POST' ? {'content-type': 'application/json'} : {}),
          ...(req.headers.cookie ? {cookie: req.headers.cookie} : {})},
        body: req.method === 'POST' ? Buffer.concat(chunks) : undefined,
      }));
      const cookies = reply.headers.getSetCookie();
      if (cookies.length) res.setHeader('Set-Cookie', cookies);
      const contentType = reply.headers.get('content-type');
      if (contentType) res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'no-store');
      res.writeHead(reply.status).end(reply.body ? Buffer.from(await reply.arrayBuffer()) : undefined);
    } catch { if (!res.headersSent) res.writeHead(503); res.end(); }
  });
  await new Promise((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(socketPath, () => { srv.off('error', reject); resolve(); });
  });
  try { await chmod(socketPath, 0o660); }
  catch (error) { await new Promise(resolve => srv.close(resolve)); throw error; }
  const bind = await lstat(socketPath);
  return async () => {
    await new Promise((resolve, reject) => srv.close(error => error ? reject(error) : resolve()));
    const entry = await lstat(socketPath).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (entry?.isSocket() && entry.dev === bind.dev && entry.ino === bind.ino) await unlink(socketPath);
  };
}
