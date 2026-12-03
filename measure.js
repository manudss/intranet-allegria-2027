const { execFile } = require('child_process');
const http = require('http');
const WebSocket = require('ws');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let msgId = 0;
function send(ws, method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    const onMsg = (raw) => { const m = JSON.parse(raw); if (m.id === id) { ws.off('message', onMsg); m.error ? reject(new Error(method)) : resolve(m.result); } };
    ws.on('message', onMsg);
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(ws, expr) { const r = await send(ws, 'Runtime.evaluate', { expression: expr, returnByValue: true }); return r.result ? r.result.value : undefined; }
async function getWsUrl() {
  for (let i = 0; i < 40; i++) {
    try { const list = await new Promise((res, rej) => { http.get('http://127.0.0.1:9223/json/list', (r) => { let d=''; r.on('data',(c)=>(d+=c)); r.on('end',()=>res(JSON.parse(d))); }).on('error', rej); }); const p = list.find((t) => t.type === 'page'); if (p) return p.webSocketDebuggerUrl; } catch {}
    await sleep(500);
  }
  throw new Error('no devtools');
}
(async () => {
  const chrome = execFile('google-chrome-stable', ['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=9223','--window-size=1440,1000','about:blank'], () => {});
  try {
    const ws = new WebSocket(await getWsUrl());
    await new Promise((r) => ws.on('open', r));
    await send(ws, 'Page.enable');
    await send(ws, 'Page.navigate', { url: 'http://localhost:4201/' });
    await sleep(3500);
    await evaluate(ws, `localStorage.setItem('allegria_access_token', ${JSON.stringify(process.env.AL_TOKEN)}); localStorage.setItem('alegria.appearance.v1','dark'); "ok"`);
    await send(ws, 'Page.navigate', { url: 'http://localhost:4201/missions-benevoles' });
    await sleep(6000);
    const out = await evaluate(ws, `(() => {
      const tf = document.querySelector('tui-textfield.search-field');
      const tfInner = tf && getComputedStyle(tf).backgroundColor;
      const date = document.querySelector('.date-filter .event-date-selector');
      const dateBg = date && getComputedStyle(date).backgroundColor;
      const probe = document.createElement('div');
      probe.style.background = 'var(--tui-background-neutral-1)';
      document.body.appendChild(probe);
      const n1 = getComputedStyle(probe).backgroundColor;
      probe.style.background = 'var(--tui-background-base)';
      const base = getComputedStyle(probe).backgroundColor;
      probe.remove();
      const tfPart = tf && tf.querySelector('input') && getComputedStyle(tf.querySelector('input')).backgroundColor;
      return JSON.stringify({ tfInner, tfPart, dateBg, n1, base });
    })()`);
    console.log(out);
    ws.close();
  } finally { chrome.kill('SIGKILL'); }
})().catch((e) => { console.error(e); process.exit(1); });
