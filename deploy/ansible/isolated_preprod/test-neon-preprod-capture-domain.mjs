import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCapture } from './neon-preprod-capture-domain.mjs';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const kid='fixture-key';
const now=1798282800000;
const endpoint='ep-falling-boat-bhax47ko';
const base='https://ep-falling-boat-bhax47ko.neonauth.c-10.eu-central-1.aws.neon.tech/allegria_auth_preprod/auth';
const callback='https://test-intranet.alegria2027.fr/api/auth/test-account';
const mail='nouveau.test+jour-j@test.alegria2027.fr';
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
  for(const [opts,status] of [[{email:'alice@example.net'},403],[{email:'bad..dot@test.alegria2027.fr'},403],[{intent:'forget-password'},403],
      [{endpoint:'ep-unrelated'},403],[{callback:'https://wrong.test'},400],[{time:now-61000},401],[{time:now+61000},401]]) {
    assert.equal((await handle(...build('send.magic_link',opts))).status,status);
  }
  assert.equal((await handle(...build('send.otp'))).status,403);assert.equal(calls.length,1);
});
test('credential signup fits the full permitted test domain, malformed or altered events do not', async()=>{
  const handle=makeCapture({lookup:async()=>publicKey,deliver:async()=>assert.fail('should not deliver'),now:()=>now});
  assert.deepEqual((await handle(...build('user.before_create'))).body,{allowed:true});
  for(const opts of [{email:'bad..dot@test.alegria2027.fr'},{email:'recette-webhook@example.net'},{provider:'google'},
    {email:'mail@test.alegria2027.fr.invalid'},{email:'x\r\ny@test.alegria2027.fr'}]) assert.equal((await handle(...build('user.before_create',opts))).body.allowed,false);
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
