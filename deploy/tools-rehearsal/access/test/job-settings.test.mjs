import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:https';
import { spawn, execFile } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { callbackHost, loadJobSettings, toolNames } from '../job-settings.mjs';

const configFor = (issuer, intranetOrigin) => Object.fromEntries(Object.entries(toolNames).map(([tool, name]) => {
  const resource = `https://${callbackHost(tool)}/`;
  return [name, { issuer, intranet_origin: intranetOrigin, id: `fictional-${name}`, client_secret: `fixture-client-secret-${name}`,
    callback: `${resource}auth/callback`, resource, entitlement_token: `fixture-server-entitlement-token-${name}` }];
}));
function define(t) {
  const dir = mkdtempSync(join(tmpdir(), 'suite-job-fixture-'));
  t.after(() => rmSync(dir, { recursive:true, force:true }));
  return dir;
}

test('private job contract requires exact parameters, separate credentials and a non-linked 0600 file', (t) => {
  const dir = define(t);
  const path = join(dir, 'job.json');
  const issuer = 'https://neon-fixture.invalid/team', intranetOrigin = 'https://intranet-fixture.invalid';
  const values = configFor(issuer,intranetOrigin);
  const read = () => loadJobSettings(path, { issuer, intranetOrigin });
  writeFileSync(path, JSON.stringify(values), { mode:0o600 });
  assert.equal(read().cloud.id, 'fictional-nextcloud');
  assert.equal(read().visio.clientSecret, 'fixture-client-secret-jitsi');
  const link = join(dir,'link.json');
  symlinkSync(path,link);
  assert.throws(() => loadJobSettings(link,{ issuer,intranetOrigin }));
  chmodSync(path,0o644);
  assert.throws(read);
  chmodSync(path,0o600);
  const reject = (mutate) => { const copy=structuredClone(values); mutate(copy); writeFileSync(path,JSON.stringify(copy)); assert.throws(read); };
  reject(v=>{ v.jitsi.callback=v.mailpit.callback; });
  reject(v=>{ v.nextcloud.issuer='https://other.invalid/team'; });
  reject(v=>{ v.mailpit.intranet_origin='https://different-site.invalid'; });
  reject(v=>{ v.jitsi.entitlement_token=v.nextcloud.entitlement_token; });
  reject(v=>{ v.mailpit.resource=v.mailpit.resource.slice(0,-1); });
  reject(v=>{ v.nextcloud.anExtraField='ignored'; });
});

test('private job file starts the three fixture clients on a single loopback TLS listener', async (t) => {
  const dir = define(t);
  const filename=join(dir,'job.json');
  const [cert,key]=[process.env.SUITE_FIXTURE_CERT,process.env.SUITE_FIXTURE_KEY];
  let discoveries=0;
  const fixture=createServer({cert:readFileSync(cert),key:readFileSync(key)},(req,res)=> {
    if(req.url!=='/team/.well-known/openid-configuration') return res.writeHead(404).end();
    discoveries++;
    const issuer = `https://127.0.0.1:${fixture.address().port}/team`;
    res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({ issuer, authorization_endpoint:`${issuer}/authorize`,
      token_endpoint:`${issuer}/token`, userinfo_endpoint:`${issuer}/userinfo`, jwks_uri:`${issuer}/jwks`, scopes_supported:['openid'],
      code_challenge_methods_supported:['S256'], token_endpoint_auth_methods_supported:['client_secret_basic'],
      response_types_supported:['code'], subject_types_supported:['public'], id_token_signing_alg_values_supported:['RS256'] }));
  });
  await new Promise(resolve=>fixture.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>fixture.close(resolve)));
  const intranetOrigin=`https://127.0.0.1:${fixture.address().port}`;
  const issuer = `${intranetOrigin}/team`;
  writeFileSync(filename,JSON.stringify(configFor(issuer,intranetOrigin)),{mode:0o600});
  const child=spawn(process.execPath,[fileURLToPath(new URL('../private-lab.mjs',import.meta.url)),'--job-settings',cert,key,filename],{
    env:{...process.env,SUITE_EXPECTED_ISSUER:issuer,SUITE_EXPECTED_INTRANET_ORIGIN:intranetOrigin},stdio:['ignore','pipe','pipe'],
  });
  const closed=once(child,'close');
  t.after(async()=>{ child.kill(); await closed; });
  const readiness = new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('Private callback listener did not start')),5000);
    child.once('exit',()=>{ clearTimeout(timer); reject(new Error('Private callback listener stopped')); });
    child.stdout.on('data',data=>{ if(String(data).includes('loopback:19443')) { clearTimeout(timer); resolve(); } });
  });
  await readiness;
  assert.equal(discoveries,3);
  if(process.env.SUITE_BROWSER_PREFLIGHT==='1') {
    const args = [fileURLToPath(new URL('../browser-preflight.mjs',import.meta.url)), cert];
    if(process.env.SUITE_BROWSER_PUBLIC_HTTPS) args.push(process.env.SUITE_BROWSER_PUBLIC_HTTPS);
    const { stdout }=await promisify(execFile)(process.execPath,args,{timeout:45000});
    assert.equal((stdout.match(/private HTTPS callback 401/g)||[]).length,3);
    if(args.length===3) assert.match(stdout,/independent HTTPS origin loaded/);
  }
});
