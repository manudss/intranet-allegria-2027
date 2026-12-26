import assert from 'node:assert/strict';
import { test } from 'node:test';
import { enroll, provisioner, validEmail } from './volunteer-broker.mjs';
const operator='dedicated-op@test.alegria2027.fr';
const email='b+tc.26@test.alegria2027.fr';
const password='fictional-volunteer-test-only-1';
const user={id:'test-subject-20261226',email,emailVerified:true,role:'user'};
function make(created, actor={email:operator,role:'admin',emailVerified:true}) {
  const traffic=[];
  const f=provisioner({account:operator,secret:'fictional-operator-test-only-1',call:async(url,spec)=>{
    const path=new URL(url).pathname;
    traffic.push({path,data:JSON.parse(spec.body),scope:spec.headers.origin,sent:!!spec.headers.cookie});
    if(path.endsWith('/sign-in/email'))return new Response(JSON.stringify({user:actor}),{headers:{'set-cookie':'__Secure-neon-auth.session_token=example; Path=/; Secure'}});
    if(path.endsWith('/sign-out'))return new Response('{}');
    if(created instanceof Error)throw created;
    return created;
  }});
  return [f,traffic];
}
test('accept exact valid capture domain and send a preverified provider user without mail',async()=>{
  assert(validEmail(email));
  for(const e of ['null',operator+'.example','a..b@test.alegria2027.fr','a@other.example','a@test.alegria2027.fr@other.example']) assert(!validEmail(e));
  const [run,traffic]=make(new Response(JSON.stringify({user})));
  assert.deepEqual(await run({email,password}), {status:201,body:{email,subject:user.id,emailVerified:true,role:'user'}});
  assert.deepEqual(traffic.map(t=>t.path.split('/auth/')[1]),['sign-in/email','admin/create-user','sign-out']);
  assert(traffic.every(t=>t.scope==='https://test-intranet.alegria2027.fr'));
  assert.deepEqual(traffic[1].data,{email,password,name:email,role:'user',data:{emailVerified:true}});
  assert(traffic[1].sent);
});
test('reject extra roles, outside domain, own address, and wrong operator policy',async()=>{
  const [run,traffic]=make(new Error('not called'),{email:operator,role:'user',emailVerified:true});
  for(const x of [{email,password,role:'admin'},{email:'a@example.invalid',password},{email:operator,password}]) assert.equal((await run(x)).status,400);
  assert.equal(traffic.length,0);assert.equal((await run({email,password})).status,503);
  assert.equal(traffic.some(x=>x.path.endsWith('create-user')),false);
});
test('do not adopt a duplicate or wrong runtime subject and do not retry on ambiguous provider result',async()=>{
  for(const [r,expected] of [
    [new Response(JSON.stringify({code:'USER_ALREADY_EXISTS'}),{status:422}),409],
    [new Response(JSON.stringify({user:{...user,role:'admin'}})),503],
    [new Response(JSON.stringify({user:{...user,emailVerified:false}})),503],
    [new Response(JSON.stringify({user:{...user,email:'other@test.alegria2027.fr'}})),503],
    [new Error('timeout'),503],
  ]) {
    const [run,traffic]=make(r);assert.equal((await run({email,password})).status,expected);
    assert.equal(traffic.filter(x=>x.path.endsWith('create-user')).length,1);
    assert.equal(traffic.at(-1).path.endsWith('sign-out'),true);
  }
});

const profile={actorId:1,firstName:'Fictif',lastName:'Recette',email,phone:null,password};
test('authorize application actor before provider operation, then bind the returned subject only',async()=>{
  const [run,traffic]=make(new Response(JSON.stringify({user})));
  const queries=[];
  const sql=async(query,params)=>{
    queries.push({query,params});
    return queries.length===1?{rows:[{ok:true}]}:{rows:[{volunteer_id:2,user_id:3}]};
  };
  assert.deepEqual(await enroll(profile,{run,sql}), {status:201,body:{email,role:'user',emailVerified:true,volunteerId:2,userId:3}});
  assert.deepEqual(queries.map(v=>v.params),[[1,email],[1,'Fictif','Recette',email,null,user.id]]);
  assert.equal(traffic.filter(t=>t.path.endsWith('create-user')).length,1);
});
test('post-provider database uncertainty never returns a usable success, or retries',async()=>{
  let calls=0; let reads=0;
  const run=async()=>{calls++;return {status:201,body:{email,subject:user.id}};};
  const blocked=await enroll(profile,{run,sql:async()=>({rows:[{ok:false}]})});
  assert.deepEqual(blocked,{status:409});assert.equal(calls,0);
  const failed=await enroll(profile,{run,sql:async()=>{
    reads++;if(reads===1)return {rows:[{ok:true}]};throw new Error('uncertain result');
  }});
  assert.deepEqual(failed,{status:503});assert.equal(calls,1);assert.equal(reads,2);
});
