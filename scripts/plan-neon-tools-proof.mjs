#!/usr/bin/env node
// Read-only: plan exactly the three callbacks verified in the private tunnel.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/neon-team-oauth-private-proof.json', import.meta.url), 'utf8'));

export function planToolsProof(origin, run, branch) {
  if (!/^[1-9][0-9]{0,23}$/.test(run ?? '') || !/^br-[a-z0-9-]{1,59}$/.test(branch ?? '') ||
      !new RegExp(`^https://al-na-${run}-api(?:-[a-z0-9]+)?\\.onrender\\.com$`).test(origin ?? '')) {
    throw new Error('Indicate this dedicated test run, child branch and exact disposable app origin.');
  }
  if (['br-muddy-unit-b2qd1ucv', 'br-winter-river-b2h8ysln'].includes(branch) || run === '5154400073300001') {
    throw new Error('Refusing the mail pilot or template.');
  }
  const root = `https://console.neon.tech/api/v2/projects/noisy-wind-48690750/branches/${branch}`;
  const verify = { branch, exactName: `preview/neon-tools-proof-${run}`, template: 'br-winter-river-b2h8ysln',
    authDatabase: 'allegria_tools_auth_preview', origin, free: true, privateTunnelOnly: true };
  const configure = { url: `${root}/auth/plugins/oauth-provider`, method: 'PATCH', body: {
    enabled: true, login_page: `${origin}/api/sso/team/login`, consent_page: `${origin}/api/sso/team/consent`,
    mcp: { resource: '' }, resources: fixture.clients.map(c => ({ identifier: c.resource })),
  } };
  const clients = fixture.clients.map(c => ({ tool: c.tool, url: `${root}/auth/oauth-provider/clients`, method: 'POST',
    body: { name: c.name, redirect_uris: [c.callback], type: 'confidential', resources: [c.resource], skip_consent: false },
    requestedScopes: fixture.requestedScopes }));
  return { readOnlyPlan: true, verify, configure, clients };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [origin, run, branch] = process.argv.slice(2);
  console.log(JSON.stringify(planToolsProof(origin, run, branch), null, 2));
}
