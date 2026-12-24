import { createServer } from 'node:https';
import { readFileSync } from 'node:fs';
import { createHash, createPublicKey } from 'node:crypto';
import { createRequire } from 'node:module';
import { SignJWT } from '../access/node_modules/jose/dist/webapi/index.js';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const proxy = require('http-proxy').createProxyServer({ target: 'http://127.0.0.1:19189', ws: true, xfwd: true });
const [, , certFile, tlsKey, secretFile] = process.argv;
if (!certFile || !tlsKey || !secretFile) throw new Error('Usage: node jitsi/browser-smoke.local.mjs CERT KEY FIXTURE-JWT-KEY-FILE');
const host = 'visio.suite-rehearsal.invalid';
const origin = `https://${host}`;
const appId = 'alegria-suite-jitsi-fixture';
const cert = readFileSync(certFile);
const jwtKey = new TextEncoder().encode(readFileSync(secretFile, 'utf8').trim());
const spki = createHash('sha256').update(createPublicKey(cert).export({ format:'der', type:'spki' })).digest('base64');
const reverse = createServer({cert,key:readFileSync(tlsKey)}, (req,res) => {
  if (req.headers.host !== host) return res.writeHead(421).end();
  proxy.web(req,res);
});
reverse.on('upgrade',(req,socket,head)=> {
  if (req.headers.host !== host) return socket.destroy();
  proxy.ws(req,socket,head);
});
proxy.on('error',(_err,_req,out) => { if (out.writeHead) out.writeHead(502).end(); else out.destroy(); });
await new Promise((resolve) => reverse.listen(19443, '127.0.0.1', resolve));
const browser = await chromium.launch({ executablePath:'/usr/bin/google-chrome', headless:true,
  args:['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--no-proxy-server',
  `--host-resolver-rules=MAP ${host} 127.0.0.1:19443, MAP * ~NOTFOUND`, `--ignore-certificate-errors-spki-list=${spki}`,
  '--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'] });
const tokenFor = (room) => new SignJWT({ room })
  .setProtectedHeader({alg:'HS256',typ:'JWT'}).setIssuer(appId).setAudience(appId).setSubject(host)
  .setIssuedAt().setExpirationTime('90s').sign(jwtKey);
async function check(name, room, token) {
  const c = await browser.newContext({ permissions: ['camera', 'microphone'] });
  await c.addInitScript(() => { localStorage.setItem('features/base/settings', JSON.stringify({displayName:'Organisateur fictif'})); });
  const page = await c.newPage();
  const errors = [];
  let ws = 0;
  const key = (url) => { const path = new URL(url).pathname; return path.match(/conference-request|xmpp-websocket|http-bind/)?.[0]; };
  const endpoints = [];
  page.on('response', res => { const k=key(res.url()); if(k) endpoints.push(`${k}:${res.status()}`); });
  page.on('websocket', () => { ws++; });
  page.on('console', (msg) => {
    if (msg.type() === 'error' && /(not.authorized|authentication|not-allowed|token verification|connection|conference\.failed)/i.test(msg.text())) {
      const line = msg.text().match(/not.authorized|authentication|not-allowed|token verification|conference\.failed|connection/i)?.[0];
      if (line && !errors.includes(line)) errors.push(line);
    }
  });
  try {
    const url = new URL('/'+room,origin);
    if (token) url.searchParams.set('jwt',token);
    url.hash = 'config.prejoinConfig.enabled=false&config.startWithAudioMuted=true&config.startWithVideoMuted=true';
    await page.goto(url.href,{timeout:12000, waitUntil:'domcontentloaded'}).catch(() => null);
    // Pinned Jitsi can join directly when prejoin is disabled; the button is optional.
    await page.getByRole('button',{name:/join meeting|rejoindre la réunion/i}).first().click({timeout:4500}).catch(() => null);
    const joined = await page.waitForFunction(() => {
      const a=globalThis.APP;
      const conf=a?.store?.getState()?.['features/base/conference']?.conference;
      const role=a?.store?.getState()?.['features/base/participants']?.local?.role || conf?.getRole?.();
      return Boolean(conf?.isJoined?.() && role === 'moderator');
    },undefined,{timeout:9500}).then(()=>true).catch(()=>false);
    const state = await page.evaluate(() => {
      const s=globalThis.APP?.store?.getState();
      const conf=s?.['features/base/conference'];
      return { startup: !!s, joined: Boolean(conf?.conference?.isJoined?.()), role: s?.['features/base/participants']?.local?.role || conf?.conference?.getRole?.() || null,
        error: conf?.error?.name || conf?.error?.code || null,
        notice: Array.from(document.querySelectorAll('[role="alert"],h1,h2')).map(e=>e.innerText?.trim()).filter(Boolean).slice(0,5) };
    }).catch(()=>({startup:false}));
    console.log(JSON.stringify({name, joinedAsModerator:joined, websocketCount:ws, ...state, errors, endpoints: [...new Set(endpoints)]}));
    if (joined && name==='organizer' && process.env.SUITE_SCREENSHOT) await page.screenshot({path:process.env.SUITE_SCREENSHOT});
    return { ...state, joinedAsModerator: joined, ws };
  } finally { await c.close(); }
}
try {
  const intended = 'alegria-isolated-organizer';
  const results = await Promise.all([
    check('organizer', intended, await tokenFor(intended)),
    check('wrong-room', 'alegria-isolated-other-room', await tokenFor(intended)),
    check('no-token', 'alegria-isolated-no-token', null),
  ]);
  if (!results[0].joinedAsModerator || results[1].joined || results[2].joined || !results.every(r => r.startup)) process.exitCode=1;
} finally {
  await browser.close();
  await new Promise((resolve) => reverse.close(resolve));
}
