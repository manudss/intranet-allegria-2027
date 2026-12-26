import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCapture } from './neon-preprod-capture-pilot.mjs';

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

test('only the single exact preverified pilot admitted during its timebox; no mail changes',async()=>{
  const pilot='pilot-seed-2612-m84r@test.alegria2027.fr';
  const options={lookup:async()=>publicKey,deliver:async()=>assert.fail('seed mail is forbidden'),now:()=>now};
  const handle=makeCapture({...options,pilotDeadline:now+1000});
  assert.equal((await handle(...build('user.before_create',{email:pilot,verified:true,role:'user'}))).body.allowed,true);
  for (const opts of [{email:pilot,verified:false},{email:pilot,verified:'true'},{email:pilot},{email:pilot,verified:true,role:'admin'},
    {email:pilot,verified:true,provider:'google'},{email:'admin@test.alegria2027.fr',verified:true},{email:'admin@example.net',verified:true}])
    assert.equal((await handle(...build('user.before_create',opts))).body.allowed,false);
  assert.equal((await handle(...build('send.otp',{email:pilot,verified:true,otpType:'email-verification'}))).status,403);
  assert.equal((await makeCapture({...options,pilotDeadline:now})(...build('user.before_create',{email:pilot,verified:true}))).body.allowed,false);
});
