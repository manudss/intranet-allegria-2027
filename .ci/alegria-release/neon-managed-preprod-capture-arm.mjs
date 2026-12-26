// Only the authenticated dedicated preproduction environment may reach this write path.
import assert from 'node:assert/strict';
const base='https://console.neon.tech/api/v2/projects/snowy-voice-57938263';
const path='/branches/br-shy-tooth-bhi2mm60/auth';
const origin='https://test-intranet.alegria2027.fr';
const hook=origin+'/_alegria-neon-preprod-verification';
const issuer='https://ep-falling-boat-bhax47ko.neonauth.c-10.eu-central-1.aws.neon.tech/allegria_auth_preprod/auth';
const events=['send.magic_link','send.otp','user.before_create'];
const key=process.env.NEON_MANAGED_PREPROD_API_KEY;
const mode='otp';
async function api(method,p,body) {
  const r=await fetch(base+p,{method,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000),
    headers:{authorization:`Bearer ${key}`,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  if(!r.ok) throw new Error(`${method} ${p.slice(path.length)} code ${r.status}`);
  const raw=await r.text();return raw?JSON.parse(raw):{};
}
const setting=()=>api('GET',path+'/email_and_password');
const capture=()=>api('GET',path+'/webhooks');
const captureMatches=c=>c.enabled===true && c.webhook_url===hook && c.timeout_seconds===6 &&
  JSON.stringify([...c.enabled_events].sort())===JSON.stringify([...events].sort());
const emailMatches=e=>e.enabled===true && e.disable_sign_up===false && e.require_email_verification===true &&
  e.email_verification_method===mode && e.auto_sign_in_after_verification===false && e.send_verification_email_on_sign_up===true && e.send_verification_email_on_sign_in===false;
async function arm() {
  assert(key,'Missing authorized dedicated key');
  const [p,a,domains,oauth,local,pw,before]=await Promise.all([api('GET',''),api('GET',path),api('GET',path+'/domains'),api('GET',path+'/oauth_providers'),api('GET',path+'/allow_localhost'),setting(),capture()]);
  assert(p.project.name==='alegria-ovh-preproduction-auth' && a.auth_provider==='better_auth' && a.base_url===issuer && a.branch_id==='br-shy-tooth-bhi2mm60');
  assert(domains.domains.length===1 && domains.domains[0].domain===origin && oauth.providers.length===0 && local.allow_localhost===false);
  assert(pw.enabled===true && pw.disable_sign_up===false && ((!pw.require_email_verification&&!pw.send_verification_email_on_sign_up&&!pw.send_verification_email_on_sign_in) || emailMatches(pw)));
  assert(before.enabled===false || captureMatches(before));
  const r=await fetch(hook,{method:'POST',redirect:'error',signal:AbortSignal.timeout(6000),headers:{'Content-Type':'application/json'},body:'{}'});
  assert(r.status===401 && (await r.text()).trim()==='{}','Signed capture endpoint not independently verified on HTTPS');
  const status=await fetch(issuer+'/.well-known/jwks.json',{redirect:'error',signal:AbortSignal.timeout(6000)});
  assert(status.ok && (await status.json()).keys.some(k=>k.kty==='OKP'&&k.crv==='Ed25519'),'Exact managed issuer verification keys unavailable');
  if(before.enabled===false) await api('PUT',path+'/webhooks',{enabled:true,webhook_url:hook,enabled_events:events,timeout_seconds:6});
  assert(captureMatches(await capture()),'Capture delivery routing is not attested; do not submit fake signup');
  if(!emailMatches(pw)) await api('PATCH',path+'/email_and_password',{enabled:true,disable_sign_up:false,require_email_verification:true,
    email_verification_method:mode,auto_sign_in_after_verification:false,send_verification_email_on_sign_up:true,send_verification_email_on_sign_in:false});
  assert(emailMatches(await setting())&&captureMatches(await capture()),'Exact verification settings did not read back');
  console.log('Isolated signing keys, HTTPS webhook and no built-in delivery for subscribed capture events confirmed. Email signup remains open; fictional verification only. No signup submitted.');
}
arm().catch(e=>{console.error('Managed provider capture not armed or needs reconciliation. '+(/^((PUT|PATCH|GET) \/?[a-z_]* code \d{3}|[A-Za-z ;]+)$/.test(e.message)?e.message:''));process.exitCode=1;});
