// Verbatim copy of deploy/tools-rehearsal/access/job-settings.mjs at pinned launcher commit
// 1b858dcc8060c60ec45399d9923a11350a5d2549 (branch feat/alegria-tools-rehearsal).
// Used only to replay the real launcher reader against the produced job settings file.
import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs';

export const toolNames = Object.freeze({ cloud: 'nextcloud', visio: 'jitsi', mailpit: 'mailpit' });
export const callbackHost = (tool) => `${tool}.suite-rehearsal.invalid`;

export function loadJobSettings(path, { issuer, intranetOrigin }) {
  const fail = () => { throw new Error('Invalid isolated job configuration'); };
  const valid = (value, originOnly) => {
    if (typeof value !== 'string') fail();
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash || (originOnly && u.origin !== value)) fail();
  };
  valid(issuer, false);
  valid(intranetOrigin, true);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let config;
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.uid !== process.getuid() || (st.mode & 0o777) !== 0o600 || st.size > 16384) fail();
    config = JSON.parse(readFileSync(fd, 'utf8'));
  } finally { closeSync(fd); }
  if (!config || Array.isArray(config) || typeof config !== 'object' || Object.keys(config).length !== 3) fail();
  const ids = new Set(), keys = new Set();
  const output = {};
  for (const [tool, name] of Object.entries(toolNames)) {
    const v = config[name];
    const wanted = ['issuer','intranet_origin','id','client_secret','callback','resource','entitlement_token'];
    if (!v || Object.keys(v).length !== wanted.length || !wanted.every(k => Object.hasOwn(v,k))) fail();
    const origin = `https://${callbackHost(tool)}`;
    if (v.issuer !== issuer || v.intranet_origin !== intranetOrigin || v.callback !== origin + '/auth/callback' || v.resource !== origin + '/') fail();
    if (![v.id, v.client_secret, v.entitlement_token].every(t => typeof t === 'string' && /^[\x21-\x7e]{1,512}$/.test(t))) fail();
    if (ids.has(v.id) || keys.has(v.client_secret) || keys.has(v.entitlement_token) || v.client_secret === v.entitlement_token) fail();
    ids.add(v.id); keys.add(v.client_secret); keys.add(v.entitlement_token);
    output[tool] = Object.freeze({issuer, intranetOrigin, id: v.id, callback: v.callback,
      resource: v.resource, clientSecret: v.client_secret, entitlementToken: v.entitlement_token});
  }
  return Object.freeze(output);
}
