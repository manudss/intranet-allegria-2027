import { createServer } from 'node:https';
import { readFileSync, lstatSync } from 'node:fs';
import { createGate } from './gate.mjs';
import { makeOidcClient } from './client.mjs';
import { makeStaffAuthorizer } from './entitlements.mjs';

const names = Object.freeze({ cloud: 'cloud', visio: 'visio', mailpit: 'mailpit' });
const contractTools = Object.freeze({ cloud: 'nextcloud', visio: 'jitsi', mailpit: 'mailpit' });
const files = process.argv.slice(2);
if (files.length !== 2 && files.length !== 3) throw new Error('Usage: node private-lab.mjs CERT KEY [LOCAL-LAB-SETTINGS]');
function secret(path) {
  const st = lstatSync(path);
  if (!st.isFile() || (st.mode & 0o077) !== 0 || st.uid !== process.getuid()) throw new Error('Secret file must be private and owned by the lab operator');
  return readFileSync(path).toString().trimEnd();
}
const settings = files[2] ? JSON.parse(secret(files[2])) : null;
if (settings && settings.confirm !== 'suite-rehearsal-only') throw new Error('Absent rehearsal guard');
const hosts = new Map();
for (const [tool, name] of Object.entries(names)) {
  const host = `${name}.suite-rehearsal.invalid`;
  const origin = `https://${host}`;
  const registered = settings?.clients?.[tool];
  let client, authorizeStaff;
  if (settings) {
    if (!registered?.id || registered.callback !== origin + '/auth/callback' || registered.resource !== origin + '/') throw new Error('Wrong registered callback or resource');
    client = await makeOidcClient({ issuer: settings.issuer, clientId: registered.id, secret: secret(registered.secretFile), callback: registered.callback, resource: registered.resource });
    authorizeStaff = makeStaffAuthorizer({ intranetOrigin: settings.intranetOrigin, teamIssuer: settings.issuer, tool: contractTools[tool], serviceBearer: secret(registered.entitlementFile) });
  }
  hosts.set(host, createGate({ origin, tool, oidcClient: client, authorizeStaff, preview: !settings }));
}
const server = createServer({ cert: readFileSync(files[0]), key: readFileSync(files[1]), minVersion: 'TLSv1.2' }, async (req, res) => {
  const host = req.headers.host;
  const gate = hosts.get(host);
  if (!gate || req.socket.servername !== host) { res.writeHead(421).end(); return; }
  // This local launcher proves callback admission only; never proxies real tool traffic or an internal auth endpoint.
  if (!req.url?.startsWith('/auth/')) { res.writeHead(404).end(); return; }
  await gate(req, res);
});
server.listen(19443, '127.0.0.1', () => console.log('Three private HTTPS callback hosts are listening on loopback:19443.'));
