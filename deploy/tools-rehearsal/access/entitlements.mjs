const toolForGrant = Object.freeze({ 'cloud.access': 'nextcloud', 'visio.organize': 'jitsi', 'mailpit.read': 'mailpit' });

async function readDecision(response) {
  if (response.status !== 200 || !response.headers.get('content-type')?.toLowerCase().startsWith('application/json') || !response.body) {
    await response.body?.cancel();
    throw new Error('Authorization service rejected the request');
  }
  const r = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await r.read();
      if (done) break;
      bytes += value.length;
      if (bytes > 512) throw new Error('Unexpected authorization reply');
      chunks.push(Buffer.from(value));
    }
  } finally {
    await r.cancel();
  }
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!body || typeof body !== 'object' || Object.keys(body).length !== 1 || typeof body.allowed !== 'boolean') throw new Error('Unexpected authorization decision');
  return body.allowed;
}

/** One gate instance, one tool, one server-only Bearer secret. No retries or positive cache. */
export function makeStaffAuthorizer({ intranetOrigin, teamIssuer, tool, serviceBearer }) {
  const base = new URL(intranetOrigin);
  if (base.protocol !== 'https:' || base.origin !== intranetOrigin || base.username || base.password) throw new Error('Invalid intranet origin');
  const issuer = new URL(teamIssuer);
  if (issuer.protocol !== 'https:' || issuer.search || issuer.hash || issuer.username || issuer.password) throw new Error('Invalid team issuer');
  if (!Object.values(toolForGrant).includes(tool)) throw new Error('Unsupported tool');
  if (typeof serviceBearer !== 'string' || !/^[A-Za-z0-9._~+/-]{24,512}={0,2}$/.test(serviceBearer)) throw new Error('Invalid service credential');
  const endpoint = new URL(`/api/sso/team/entitlements/${tool}`, base);
  return async ({ issuer, sub, grant, room }) => {
    if (issuer !== teamIssuer || typeof sub !== 'string' || !sub || sub.length > 255 || toolForGrant[grant] !== tool) return { allowed: false };
    const response = await fetch(endpoint, {
      method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(4000),
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${serviceBearer}` },
      body: JSON.stringify({ iss: issuer, sub }),
    });
    if (!await readDecision(response)) return { allowed: false };
    // The endpoint checks the active team account and the named tool grant. Room ownership is a separate gate check.
    return { allowed: true, active: true, realm: 'staff', issuer, sub, grant, ...(room ? { room } : {}) };
  };
}
