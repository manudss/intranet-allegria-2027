import { request } from 'node:http';

export const PRIVATE_AUTH_MODE = 'unix-v1';
export const PRIVATE_AUTH_SOCKET = '/run/alegria-auth/runtime/auth.sock';
export const PRIVATE_AUTH_SEED_SOCKET = '/run/alegria-auth/seed/auth.sock';

export async function fetchPrivateAuth(socketPath: string, path: string, origin: string, options: {
  body?: object; cookie?: string; signal: AbortSignal;
}): Promise<Response> {
  if (![PRIVATE_AUTH_SOCKET, PRIVATE_AUTH_SEED_SOCKET].includes(socketPath) ||
      !/^[a-z/-]+(?:\?disableCookieCache=true)?$/.test(path)) throw new Error('Private auth route refused.');
  const body = options.body === undefined ? undefined : JSON.stringify(options.body);
  return new Promise((resolve, reject) => {
    const req = request({ socketPath, path: `/api/auth/${path}`, method: body === undefined ? 'GET' : 'POST',
      headers: { origin, accept: 'application/json',
        ...(body === undefined ? {} : {'content-type': 'application/json', 'content-length': Buffer.byteLength(body)}),
        ...(options.cookie ? {cookie: options.cookie} : {}) }, signal: options.signal }, result => {
      const chunks: Buffer[] = [];
      let size = 0;
      result.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > 32_768) result.destroy(new Error('Private auth response is too large.'));
        else chunks.push(chunk);
      });
      result.once('error', reject);
      result.once('end', () => {
        try {
          const status = result.statusCode;
          if (!status || (status >= 300 && status < 400)) throw new Error('Private auth response not accepted.');
          const headers = new Headers();
          for (const value of result.headers['set-cookie'] ?? []) headers.append('set-cookie', value);
          const contentType = result.headers['content-type'];
          if (contentType) headers.set('content-type', contentType);
          resolve(new Response(chunks.length ? Buffer.concat(chunks) : null, {status, headers}));
        } catch (error) { reject(error); }
      });
    });
    req.once('error', reject);
    req.end(body);
  });
}
