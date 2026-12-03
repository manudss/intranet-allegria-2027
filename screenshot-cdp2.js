// Captures clair/sombre, desktop/mobile, + modale équipes. Drive headless Chrome via CDP.
const { execFile } = require('child_process');
const http = require('http');
const WebSocket = require('ws');
const fs = require('fs');

const TOKEN = process.env.AL_TOKEN;
const ORIGIN = 'http://localhost:4201';

const SHOTS = [
  { name: 'liste-desktop-clair', view: 'liste', mode: null, theme: 'light', mobile: false },
  { name: 'liste-desktop-sombre', view: 'liste', mode: null, theme: 'dark', mobile: false },
  { name: 'liste-mobile-clair', view: 'liste', mode: null, theme: 'light', mobile: true },
  { name: 'liste-mobile-sombre', view: 'liste', mode: null, theme: 'dark', mobile: true },
  { name: 'planning-jour-desktop-sombre', view: 'planning', mode: 'day', theme: 'dark', mobile: false },
  { name: 'par-statut-desktop-sombre', view: 'kanban', mode: null, theme: 'dark', mobile: false },
  { name: 'modale-mobile-clair', view: 'liste', mode: null, theme: 'light', mobile: true, dialog: true },
  { name: 'modale-mobile-sombre', view: 'liste', mode: null, theme: 'dark', mobile: true, dialog: true },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getWsUrl() {
  for (let i = 0; i < 40; i++) {
    try {
      const list = await new Promise((resolve, reject) => {
        http.get('http://127.0.0.1:9223/json/list', (res) => {
          let d = '';
          res.on('data', (c) => (d += c));
          res.on('end', () => resolve(JSON.parse(d)));
        }).on('error', reject);
      });
      const page = list.find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(500);
  }
  throw new Error('chrome devtools not reachable');
}

let msgId = 0;
function send(ws, method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    const onMsg = (raw) => {
      const m = JSON.parse(raw);
      if (m.id === id) {
        ws.off('message', onMsg);
        m.error ? reject(new Error(method + ': ' + JSON.stringify(m.error))) : resolve(m.result);
      }
    };
    ws.on('message', onMsg);
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(ws, expr) {
  const r = await send(ws, 'Runtime.evaluate', { expression: expr, returnByValue: true });
  return r.result ? r.result.value : undefined;
}

async function waitFor(ws, sel, timeoutMs = 40000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = await evaluate(ws, `!!document.querySelector(${JSON.stringify(sel)})`);
    if (found) return true;
    await sleep(500);
  }
  return false;
}

(async () => {
  const chrome = execFile('google-chrome-stable', [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=9223',
    '--window-size=1440,1000', '--hide-scrollbars', 'about:blank',
  ], () => {});
  try {
    const wsUrl = await getWsUrl();
    const ws = new WebSocket(wsUrl, { maxPayload: 64 * 1024 * 1024 });
    await new Promise((r) => ws.on('open', r));
    await send(ws, 'Page.enable');

    // Premier chargement : poser le jeton d'accès sur l'origine.
    await send(ws, 'Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    await send(ws, 'Page.navigate', { url: ORIGIN + '/' });
    await sleep(4000);
    await evaluate(ws, `localStorage.setItem('allegria_access_token', ${JSON.stringify(TOKEN)})`);

    for (const shot of SHOTS) {
      const file = `/downloads/pr69-contraste-${shot.name}.png`;
      if (fs.existsSync(file)) { console.log('skip', file); continue; }
      const dims = shot.mobile
        ? { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }
        : { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false };
      await send(ws, 'Emulation.setDeviceMetricsOverride', dims);
      await evaluate(
        ws,
        `localStorage.setItem('alegria.appearance.v1', ${JSON.stringify(shot.theme)});` +
          `localStorage.setItem('missions:view:1', ${JSON.stringify(shot.view)});` +
          (shot.mode ? `localStorage.setItem('missions:planningMode:1', ${JSON.stringify(shot.mode)});` : '') +
          '"ok"',
      );
      await send(ws, 'Page.navigate', { url: ORIGIN + '/missions-benevoles' });
      await sleep(2500);
      await waitFor(ws, '.filters-card');
      await waitFor(ws, 'app-filter-chip, .pl-day, table', 30000);
      await sleep(2500);
      if (shot.dialog) {
        await evaluate(ws, `document.querySelector('.ts-add')?.click(); "clicked"`);
        await waitFor(ws, 'tui-dialog .dlg', 15000);
        await sleep(1500);
      }
      const path = await evaluate(ws, 'location.pathname');
      if (path.includes('connexion') || path.includes('login')) { console.log('LOGIN-REDIRECT', file); continue; }
      const shot64 = await send(ws, 'Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(file, Buffer.from(shot64.data, 'base64'));
      console.log(file, await evaluate(ws, 'document.documentElement.dataset.theme'));
    }
    ws.close();
  } finally {
    chrome.kill('SIGKILL');
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
