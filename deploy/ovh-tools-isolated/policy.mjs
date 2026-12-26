const subject = /^[^\s\p{Cc}]{1,128}$/u;
const bearer = /^[A-Za-z0-9_-]{32,160}$/;

export function httpsUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('Invalid HTTPS URL');
  return url;
}

/** Independent server-side policy decisions. No cached positive result or caller-supplied policy URL. */
export function makeToolPolicy({ origin, issuer, tool, credential, request = fetch }) {
  const base = httpsUrl(origin);
  if (base.origin !== origin || !['mailpit', 'nextcloud'].includes(tool) || !bearer.test(credential ?? '')) throw new Error('Invalid tool policy configuration');
  httpsUrl(issuer);
  const endpoint = new URL(`/api/sso/team/entitlements/${tool}`, base);
  return async (identity) => {
    if (identity?.issuer !== issuer || typeof identity.sub !== 'string' || !subject.test(identity.sub)) return false;
    try {
      const reply = await request(endpoint, { method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(3500),
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${credential}` },
        body: JSON.stringify({ iss: issuer, sub: identity.sub }) });
      if (!reply.ok || !reply.headers.get('content-type')?.toLowerCase().startsWith('application/json') || !reply.body) {
        await reply.body?.cancel();
        return false;
      }
      const stream = reply.body.getReader();
      const chunks = [];
      let size = 0;
      try {
        for (;;) {
          const { done, value } = await stream.read();
          if (done) break;
          size += value.length;
          if (size > 512) return false;
          chunks.push(value);
        }
      } finally { await stream.cancel(); }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      return body !== null && Object.keys(body).length === 1 && body.allowed === true;
    } catch { return false; }
  };
}
