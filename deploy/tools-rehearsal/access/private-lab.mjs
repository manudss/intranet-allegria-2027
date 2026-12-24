import { createServer } from 'node:https';
import { readFileSync, lstatSync } from 'node:fs';
import { createGate } from './gate.mjs';
import { makeOidcClient } from './client.mjs';
import { makeStaffAuthorizer } from './entitlements.mjs';
import { callbackHost, loadJobSettings, toolNames } from './job-settings.mjs';

const args = process.argv.slice(2);
const fromJob = args[0] === '--job-settings';
if (fromJob) args.shift();
if (fromJob ? args.length !== 3 : args.length < 2 || args.length > 3) {
  throw new Error('Usage: node private-lab.mjs [--job-settings] CERT KEY [LOCAL-SETTINGS]');
}
function secret(path) {
  const st = lstatSync(path);
  if (!st.isFile() || (st.mode & 0o077) !== 0 || st.uid !== process.getuid()) throw new Error('Secret file must be private and owned by the lab operator');
  return readFileSync(path).toString().trimEnd();
}

async function main() {
  const [cert, key, settingsPath] = args;
  const job = fromJob ? loadJobSettings(settingsPath, {
    issuer: process.env.SUITE_EXPECTED_ISSUER, intranetOrigin: process.env.SUITE_EXPECTED_INTRANET_ORIGIN,
  }) : null;
  const settings = !fromJob && settingsPath ? JSON.parse(secret(settingsPath)) : null;
  if (settings && settings.confirm !== 'suite-rehearsal-only') throw new Error('Absent rehearsal guard');
  const hosts = new Map();
  for (const [tool, name] of Object.entries(toolNames)) {
    const host = callbackHost(tool);
    const origin = `https://${host}`;
    const registered = job?.[tool] ?? settings?.clients?.[tool];
    const testLogin = Boolean(job || settings);
    let client, authorizeStaff;
    if (testLogin) {
      if (!registered?.id || registered.callback !== origin + '/auth/callback' || registered.resource !== origin + '/') throw new Error('Wrong registered callback or resource');
      const issuer = job ? registered.issuer : settings.issuer;
      const intranetOrigin = job ? registered.intranetOrigin : settings.intranetOrigin;
      client = await makeOidcClient({ issuer, clientId: registered.id, secret: job ? registered.clientSecret : secret(registered.secretFile), callback: registered.callback, resource: registered.resource });
      authorizeStaff = makeStaffAuthorizer({ intranetOrigin, teamIssuer: issuer, tool: name, serviceBearer: job ? registered.entitlementToken : secret(registered.entitlementFile) });
    }
    hosts.set(host, createGate({ origin, tool, oidcClient: client, authorizeStaff, preview: !testLogin, privateProof: true }));
  }
  const server = createServer({ cert: readFileSync(cert), key: readFileSync(key), minVersion: 'TLSv1.2' }, async (req, res) => {
    const host = req.headers.host;
    const gate = hosts.get(host);
    if (!gate || req.socket.servername !== host) { res.writeHead(421).end(); return; }
    // Never proxies tool traffic or exposes an internal authorization endpoint.
    if (!req.url?.startsWith('/auth/')) { res.writeHead(404).end(); return; }
    await gate(req, res);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(19443, '127.0.0.1', resolve);
  });
  console.log('Three private HTTPS callback hosts are listening on loopback:19443.');
}

try { await main(); } catch {
  // Do not print provider responses, file contents, paths, or credentials in workflow logs.
  console.error('Could not start the private callback rehearsal. Check TLS, pinned issuers, permissions and configuration.');
  process.exitCode = 1;
}
