// Drive headless Chrome via CDP: log in via localStorage token, screenshot the 4 views.
const { execFile } = require('child_process');
const http = require('http');
const WebSocket = require('ws');
const fs = require('fs');

const TOKEN = process.env.AL_TOKEN;
const ORIGIN = 'http://localhost:4201';
const SHOTS = [
  { view: 'liste', mode: null, file: '/downloads/pr69-filtres-liste.png', sel: '.filters-card' },
  { view: 'planning', mode: 'day', file: '/downloads/pr69-filtres-planning-jour.png', sel: '.pl-head' },
  { view: 'planning', mode: 'multi', file: '/downloads/pr69-filtres-planning-multi.png', sel: '.pl-head' },
  { view: 'kanban', mode: null, file: '/downloads/pr69-filtres-par-statut.png', sel: '.filters-card' },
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

async function waitFor(ws, sel, timeoutMs = 45000) {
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
    await send(ws, 'Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });

    // Load origin, set auth + view prefs, then open the page.
    await send(ws, 'Page.navigate', { url: ORIGIN + '/' });
    await sleep(4000);
    await evaluate(ws, `localStorage.setItem('allegria_access_token', ${JSON.stringify(TOKEN)})`);

    for (const shot of SHOTS) {
      await evaluate(ws, `localStorage.setItem('missions:view:1', ${JSON.stringify(shot.view)});` +
        (shot.mode ? `localStorage.setItem('missions:planningMode:1', ${JSON.stringify(shot.mode)});` : '') + '"ok"');
      await send(ws, 'Page.navigate', { url: ORIGIN + '/missions-benevoles' });
      await sleep(2500);
      const ok = await waitFor(ws, shot.sel);
      // wait for actual mission content (API on free tier can be slow)
      await waitFor(ws, '.filters-card .chip, .pl-day, table', 30000);
      await sleep(2500);
      const shot64 = await send(ws, 'Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(shot.file, Buffer.from(shot64.data, 'base64'));
      console.log(shot.file, ok ? 'ok' : 'SELECTOR-TIMEOUT', await evaluate(ws, 'location.pathname'));
    }
    ws.close();
  } finally {
    chrome.kill('SIGKILL');
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
