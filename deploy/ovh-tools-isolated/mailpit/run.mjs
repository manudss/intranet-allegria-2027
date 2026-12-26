import { createServer } from 'node:http';
import { readFileSync, lstatSync } from 'node:fs';
import { makeToolPolicy } from '../policy.mjs';
import { createMailpitGate } from './gate.mjs';
import { makeMailpitClient } from './identity.mjs';

function secret(path) {
  const info = lstatSync(path);
  if (!info.isFile() || (info.mode & 0o077) || info.uid !== process.getuid()) throw new Error('Private secret file required');
  return readFileSync(path, 'utf8').trimEnd();
}

try {
  if (process.env.ALEGRIA_TOOLS_ISOLATED !== 'true') throw new Error('Isolated mode required');
  const [origin, issuer, intranet, clientId, secretFile, bridgeFile] = process.argv.slice(2);
  const authorize = makeToolPolicy({ origin: intranet, issuer, tool: 'mailpit', credential: secret(bridgeFile) });
  const client = await makeMailpitClient({ issuer, clientId, secret: secret(secretFile), callback: `${origin}/oauth2/callback` });
  const gate = createMailpitGate({ origin, client, authorize });
  const server = createServer(gate);
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(19443, '127.0.0.1', resolve); });
  console.log('Isolated Mailpit OIDC gate listening on loopback.');
} catch {
  console.error('Could not start the isolated Mailpit gate. Check configuration and provider discovery.');
  process.exitCode = 1;
}
