// Exercise the built Angular shell, not a component stub. Auth/broker HTTP are fixture doubles.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, mkdtemp, mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';

const dist = resolve(process.argv[2] ?? 'dist/apps/web/browser');
const result = resolve(process.argv[3] ?? '/tmp/alegria-mailman-browser-proof');
const browserPath = process.env.CHROME_BIN ?? 'google-chrome';
const profile = await mkdtemp(join(tmpdir(), 'alegria-probe-'));
await mkdir(result, { recursive: true });
const index = await readFile(join(dist, 'index.html'));
const types = { '.js':'text/javascript', '.html':'text/html', '.css':'text/css', '.json':'application/json', '.svg':'image/svg+xml', '.woff':'font/woff', '.woff2':'font/woff2', '.png':'image/png', '.ico':'image/x-icon' };
let state = 'ready';
let calls = 0;
let invalid = 0;
let allowed = true;
const app = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  const json = (status, body) => { res.writeHead(status, {'Content-Type':'application/json','Cache-Control':'no-store'}); res.end(JSON.stringify(body)); };
  if (path === '/api/users/me') {
    return allowed ? json(200, {id:71, firstName:'Recette', lastName:'Fictive', name:'Recette Fictive', email:'operator@fixture.example', roles:['ADMIN'], isActive:true}) : json(401, {});
  }
  if (path === '/api/access/me') return json(200, {grants: []});
  if (path === '/api/mailman-recette') {
    if (req.method === 'GET') return json(200, {state});
    if (req.method === 'POST') {
      let length = 0;
      for await (const bytes of req) length += bytes.length;
      if (length || state !== 'ready') { invalid++; return json(403, {}); }
      calls++;
      state = 'running';
      setTimeout(() => { state = 'passed'; }, 600);
      return json(202, {state});
    }
    return json(405, {});
  }
  if (path.startsWith('/api/')) return json(404, {});
  if (['/', '/recette-mailman', '/login', '/unauthorized'].includes(path)) {
    res.writeHead(200, {'Content-Type': 'text/html'}); return res.end(index);
  }
  const file = resolve(dist, `.${path}`);
  if (!file.startsWith(dist + sep)) { res.writeHead(404); return res.end(); }
  try {
    if (!(await stat(file)).isFile()) throw new Error('not a file');
    const content = await readFile(file);
    res.writeHead(200, {'Content-Type': types[extname(file)] ?? 'application/octet-stream'}); res.end(content);
  } catch { res.writeHead(404); res.end(); }
});
app.listen(0, '127.0.0.1');
await once(app, 'listening');
const origin = `http://127.0.0.1:${app.address().port}`;
const chrome = spawn(browserPath, [
  '--headless', '--no-sandbox', '--disable-gpu', '--disable-background-networking', '--disable-component-update',
  '--disable-sync', '--remote-debugging-port=0', '--remote-allow-origins=*',
  `--user-data-dir=${profile}`, 'about:blank',
], {stdio: ['ignore','ignore','pipe']});
const chromeExit = new Promise(resolve => { chrome.once('exit', resolve); chrome.once('error', resolve); });
const chromeLog = [];
chrome.stderr.on('data', data => { if (chromeLog.length < 24) chromeLog.push(String(data)); });
const sleep = (ms = 100) => new Promise(resolve => setTimeout(resolve, ms));
async function repeat(thunk, description) {
  for (let i=0; i<140; i++) {
    const result = await thunk();
    if (result) return result;
    await sleep();
  }
  throw new Error(`Timed out: ${description}`);
}
let socket;
try {
  const port = await repeat(() => readFile(join(profile, 'DevToolsActivePort'), 'utf8')
    .then(t => t.split('\n')[0]).catch(() => null), 'Chrome');
  const tabs = await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json());
  socket = new WebSocket(tabs.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve,reject) => { socket.addEventListener('open', resolve, {once:true}); socket.addEventListener('error', reject, {once:true}); });
  let next=0;
  async function command(method, params={}) {
    const id = ++next;
    return new Promise((resolve,reject) => {
      const listener = event => {
        const message = JSON.parse(event.data);
        if(message.id !== id) return;
        socket.removeEventListener('message', listener);
        clearTimeout(deadline);
        if(message.error) reject(new Error(message.error.message)); else resolve(message.result);
      };
      const deadline = setTimeout(() => { socket.removeEventListener('message', listener); reject(new Error(`Chromium did not answer ${method}`)); }, 9000);
      socket.addEventListener('message', listener);
      socket.send(JSON.stringify({id,method,params}));
    });
  }
  const run = async expression => (await command('Runtime.evaluate', {expression,returnByValue:true})).result.value;
  const shot = async name => {
    const {data} = await command('Page.captureScreenshot', {format:'png'});
    await writeFile(join(result, `${name}.png`), Buffer.from(data,'base64'));
  };
  await command('Page.enable');
  await command('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  await command('Page.navigate',{url:`${origin}/recette-mailman`});
  const button = 'app-layout app-page-layout app-mailman-fixture button, app-layout app-mailman-fixture app-page-layout button';
  await repeat(() => run(`!!document.querySelector(${JSON.stringify(button)})`), 'built Intranet shell and button');
  const box = await run(`(() => { const b = document.querySelector(${JSON.stringify(button)});const s=getComputedStyle(b);return {height:b.getBoundingClientRect().height,background:s.backgroundColor, text:b.innerText, title:document.title};})()`);
  assert.match(box.text,/Tester l’ajout et le retrait/);
  assert.match(box.title,/Recette fictive/);
  assert(box.height >= 32 && box.background !== 'rgba(0, 0, 0, 0)', JSON.stringify(box));
  await shot('mailman-intranet-shell-avant');
  const point = await run(`(() => {const r=document.querySelector(${JSON.stringify(button)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
  await command('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:1});
  await command('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',clickCount:1});
  await repeat(() => run('document.querySelectorAll("app-layout app-mailman-fixture [role=status] li").length === 3'),'three confirmations');
  assert.equal(calls,1);
  assert.equal(invalid,0);
  await shot('mailman-intranet-shell-resultat');
  await command('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await sleep(250);
  assert(await run('document.documentElement.scrollWidth <= innerWidth'));
  await shot('mailman-intranet-shell-mobile');
  allowed = false;
  await command('Page.navigate',{url:`${origin}/recette-mailman`});
  await repeat(() => run('location.pathname === "/login"'),'anonymous session redirects to login');
  assert.equal(calls,1);
  console.log('PASS: production Angular shell, Taiga action, one click, three success rows, mobile fit and anonymous login redirect. API/session double only.');
} catch (error) {
  console.error(chromeLog.join('').slice(-2500));
  throw error;
} finally {
  if (socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({id:0, method:'Browser.close'}));
  }
  await Promise.race([chromeExit, sleep(1500)]);
  if (chrome.exitCode === null && chrome.signalCode === null) {
    chrome.kill();
    await Promise.race([chromeExit, sleep(1500)]);
  }
  socket?.close();
  app.close();
  await rm(profile,{recursive:true,force:true,maxRetries:12,retryDelay:125});
}
