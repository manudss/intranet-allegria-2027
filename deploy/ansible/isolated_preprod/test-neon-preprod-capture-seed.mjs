import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCapture } from './neon-preprod-capture-seed.mjs';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const kid='fixture-key';
const now=1798282800000;
const endpoint='ep-falling-boat-bhax47ko';
const base='https://ep-falling-boat-bhax47ko.neonauth.c-10.eu-central-1.aws.neon.tech/allegria_auth_preprod/auth';
const callback='https://test-intranet.alegria2027.fr/api/auth/test-account';
const mail='recette-webhook@test.alegria2027.fr';
function build(type, opts={}) {
  const link=new URL(base+'/verify-email'); link.searchParams.set('token','fake-fixture-only'); link.searchParams.set('callbackURL',opts.callback??callback);
  const e={event_id:randomUUID(),event_type:type,context:{endpoint_id:opts.endpoint??endpoint,project_name:'alegria-ovh-preproduction-auth'},
    user:{email:opts.email??mail,email_verified:opts.verified,role:opts.role},event_data:{auth_provider:opts.provider??'credential',link_type:opts.intent??'email-verification',link_url:link.href,otp_type:opts.otpType??'sign-in',otp_code:opts.otp??'028465',
      delivery_preference:opts.channel??'email',expires_at:new Date(opts.expiry??now+300000).toISOString()}};
  const raw=Buffer.from(JSON.stringify(e));
  const header=Buffer.from(JSON.stringify({alg:'EdDSA',kid})).toString('base64url');
  const stamp=String(opts.time??now);
  const payload=Buffer.from(stamp+'.'+raw.toString('base64url')).toString('base64url');
  const sig=sign(null,Buffer.from(header+'.'+payload),privateKey).toString('base64url');
  return [raw,Object.fromEntries(Object.entries({signature:header+'..'+sig,'signature-kid':kid,timestamp:stamp,'event-type':type,'event-id':e.event_id}).map(([k,v])=>['neon-better-auth-'+k,v]))];
}
test('verified receipt only, retry deduplicated, no generic email or SMS', async()=>{
  const calls=[];const handle=makeCapture({lookup:async id=>id===kid?publicKey:undefined,deliver:async(...x)=>calls.push(x),now:()=>now});
  const request=build('send.magic_link');
  assert.deepEqual(await Promise.all([handle(...request),handle(...request)]),[{status:200,body:{allowed:true}},{status:200,body:{allowed:true}}]);
  assert.equal(calls.length,1);assert.equal(calls[0][0],mail);
  for(const [opts,status] of [[{email:'alice@example.net'},403],[{email:'admin@test.alegria2027.fr'},403],[{intent:'forget-password'},403],
      [{endpoint:'ep-unrelated'},403],[{callback:'https://wrong.test'},400],[{time:now-61000},401],[{time:now+61000},401]]) {
    assert.equal((await handle(...build('send.magic_link',opts))).status,status);
  }
  assert.equal((await handle(...build('send.otp'))).status,403);assert.equal(calls.length,1);
});
test('exact credential signup fits the allowed test aliases, malformed or altered events do not', async()=>{
  const handle=makeCapture({lookup:async()=>publicKey,deliver:async()=>assert.fail('should not deliver'),now:()=>now});
  assert.deepEqual((await handle(...build('user.before_create'))).body,{allowed:true});
  for(const opts of [{email:'admin@test.alegria2027.fr'},{email:'recette-webhook@example.net'},{provider:'google'},
    {email:'seed-operator@test.alegria2027.fr'}]) assert.equal((await handle(...build('user.before_create',opts))).body.allowed,false);
  const [body,headers]=build('user.before_create');
  assert.equal((await handle(Buffer.concat([body,Buffer.from(' ')]),headers)).status,401);
  assert.equal((await handle(body,{...headers,'neon-better-auth-event-id':randomUUID()})).status,403);
});

test('only six-digit email-verification OTPs for fictional recipients are captured', async()=>{
  const calls=[];const handle=makeCapture({lookup:async()=>publicKey,deliver:async(...x)=>calls.push(x),now:()=>now});
  const request=build('send.otp',{otpType:'email-verification'});
  assert.equal((await handle(...request)).status,200);
  assert.equal(calls[0][1],'Code de verification : 028465');
  for(const [opts,status] of [[{email:'tester@example.net'},403],[{channel:'sms'},403],[{otp:'1234567'},400],[{expiry:now-1},400]])
    assert.equal((await handle(...build('send.otp',{otpType:'email-verification',...opts}))).status,status);
  assert.equal(calls.length,1);
});

test('only the closed manifest admits a preverified administrative creation, and only during the seed window',async()=>{
  const opts={lookup:async()=>publicKey,deliver:async()=>assert.fail('seed mail is forbidden'),now:()=>now};
  const active=makeCapture({...opts,seedDeadline:now+2000});
  const closed=makeCapture({...opts,seedDeadline:now});
  const roster=["admin@test.alegria2027.fr","animator.100@test.alegria2027.fr","animator.101@test.alegria2027.fr","animator.102@test.alegria2027.fr","animator.103@test.alegria2027.fr","animator.104@test.alegria2027.fr","animator.105@test.alegria2027.fr","animator.106@test.alegria2027.fr","animator.107@test.alegria2027.fr","animator.108@test.alegria2027.fr","animator.109@test.alegria2027.fr","animator.10@test.alegria2027.fr","animator.110@test.alegria2027.fr","animator.11@test.alegria2027.fr","animator.12@test.alegria2027.fr","animator.13@test.alegria2027.fr","animator.14@test.alegria2027.fr","animator.15@test.alegria2027.fr","animator.16@test.alegria2027.fr","animator.17@test.alegria2027.fr","animator.18@test.alegria2027.fr","animator.19@test.alegria2027.fr","animator.1@test.alegria2027.fr","animator.20@test.alegria2027.fr","animator.21@test.alegria2027.fr","animator.22@test.alegria2027.fr","animator.23@test.alegria2027.fr","animator.24@test.alegria2027.fr","animator.25@test.alegria2027.fr","animator.26@test.alegria2027.fr","animator.27@test.alegria2027.fr","animator.28@test.alegria2027.fr","animator.29@test.alegria2027.fr","animator.2@test.alegria2027.fr","animator.30@test.alegria2027.fr","animator.31@test.alegria2027.fr","animator.32@test.alegria2027.fr","animator.33@test.alegria2027.fr","animator.34@test.alegria2027.fr","animator.35@test.alegria2027.fr","animator.36@test.alegria2027.fr","animator.37@test.alegria2027.fr","animator.38@test.alegria2027.fr","animator.39@test.alegria2027.fr","animator.3@test.alegria2027.fr","animator.40@test.alegria2027.fr","animator.41@test.alegria2027.fr","animator.42@test.alegria2027.fr","animator.43@test.alegria2027.fr","animator.44@test.alegria2027.fr","animator.45@test.alegria2027.fr","animator.46@test.alegria2027.fr","animator.47@test.alegria2027.fr","animator.48@test.alegria2027.fr","animator.49@test.alegria2027.fr","animator.4@test.alegria2027.fr","animator.50@test.alegria2027.fr","animator.51@test.alegria2027.fr","animator.52@test.alegria2027.fr","animator.53@test.alegria2027.fr","animator.54@test.alegria2027.fr","animator.55@test.alegria2027.fr","animator.56@test.alegria2027.fr","animator.57@test.alegria2027.fr","animator.58@test.alegria2027.fr","animator.59@test.alegria2027.fr","animator.5@test.alegria2027.fr","animator.60@test.alegria2027.fr","animator.61@test.alegria2027.fr","animator.62@test.alegria2027.fr","animator.63@test.alegria2027.fr","animator.64@test.alegria2027.fr","animator.65@test.alegria2027.fr","animator.66@test.alegria2027.fr","animator.67@test.alegria2027.fr","animator.68@test.alegria2027.fr","animator.69@test.alegria2027.fr","animator.6@test.alegria2027.fr","animator.70@test.alegria2027.fr","animator.71@test.alegria2027.fr","animator.72@test.alegria2027.fr","animator.73@test.alegria2027.fr","animator.74@test.alegria2027.fr","animator.75@test.alegria2027.fr","animator.76@test.alegria2027.fr","animator.77@test.alegria2027.fr","animator.78@test.alegria2027.fr","animator.79@test.alegria2027.fr","animator.7@test.alegria2027.fr","animator.80@test.alegria2027.fr","animator.81@test.alegria2027.fr","animator.82@test.alegria2027.fr","animator.83@test.alegria2027.fr","animator.84@test.alegria2027.fr","animator.85@test.alegria2027.fr","animator.86@test.alegria2027.fr","animator.87@test.alegria2027.fr","animator.88@test.alegria2027.fr","animator.89@test.alegria2027.fr","animator.8@test.alegria2027.fr","animator.90@test.alegria2027.fr","animator.91@test.alegria2027.fr","animator.92@test.alegria2027.fr","animator.93@test.alegria2027.fr","animator.94@test.alegria2027.fr","animator.95@test.alegria2027.fr","animator.96@test.alegria2027.fr","animator.97@test.alegria2027.fr","animator.98@test.alegria2027.fr","animator.99@test.alegria2027.fr","animator.9@test.alegria2027.fr","coordination@test.alegria2027.fr","groupes.responsable@test.alegria2027.fr","groupes.sans-agenda@test.alegria2027.fr","logistic.10@test.alegria2027.fr","logistic.11@test.alegria2027.fr","logistic.12@test.alegria2027.fr","logistic.1@test.alegria2027.fr","logistic.2@test.alegria2027.fr","logistic.3@test.alegria2027.fr","logistic.4@test.alegria2027.fr","logistic.5@test.alegria2027.fr","logistic.6@test.alegria2027.fr","logistic.7@test.alegria2027.fr","logistic.8@test.alegria2027.fr","logistic.9@test.alegria2027.fr","qr.expired@test.alegria2027.fr","qr.manager@test.alegria2027.fr","qr.no-grant@test.alegria2027.fr","qr.no-role@test.alegria2027.fr","qr.revoked@test.alegria2027.fr","qr.scanner.a@test.alegria2027.fr","qr.scanner.b@test.alegria2027.fr","qr.zone@test.alegria2027.fr","responsable.delegation.annecy@test.alegria2027.fr","responsable.delegation.grenoble@test.alegria2027.fr","responsable.delegation.marseille@test.alegria2027.fr","responsable.delegation.paris@test.alegria2027.fr","responsable.delegation@test.alegria2027.fr","sante@test.alegria2027.fr"];
  assert.equal(roster.length,140);
  for(const email of roster){
    assert.equal((await active(...build('user.before_create',{email,verified:true,role:'user'}))).body.allowed,true);
    assert.equal((await active(...build('user.before_create',{email,verified:false,role:'user'}))).body.allowed,false);
    assert.equal((await closed(...build('user.before_create',{email,verified:true,role:'user'}))).body.allowed,false);
  }
  for(const bad of [{email:'pilot-seed-2612-m84r@test.alegria2027.fr',verified:true},
    {email:'lookalike@test.alegria2027.fr',verified:true},{email:'admin@test.alegria2027.fr',verified:true,role:'admin'},
    {email:'admin@test.alegria2027.fr',verified:true,provider:'google'}])
    assert.equal((await active(...build('user.before_create',bad))).body.allowed,false);
  assert.equal((await active(...build('send.otp',{email:'admin@test.alegria2027.fr',verified:true,otpType:'email-verification'}))).status,403);
  assert.equal((await closed(...build('user.before_create',{email:mail}))).body.allowed,true);
});
