'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {state}=require('./managed-state.cjs');
const t={ database:'fake_test',role:'fake_migrate',branch:'br-fake',endpoint:'ep-fake', runtimeRole:'fake_app',
  origin:'https://test.example.invalid', issuer:'https://neon.example.invalid/test/auth', captureDomain:'fake.example.invalid' };
const source='a'.repeat(40);
const entries=Array.from({length:54},(_,i)=>({name:`M${i}`,timestamp:String(i)}));
const ledger=createHash('sha256').update(JSON.stringify(entries)).digest('hex');
function fixture({mode='empty',swaps={},entriesOverride=entries}={}) {
  const calls=[];
  const scopes={managed:mode!=='empty',other:false,accounts:mode==='empty'?0:140,signup:0,signupopen:mode==='activated',signupread:mode==='activated',...swaps};
  const client={connection:{stream:{encrypted:true,authorized:true}},connect:async()=>calls.push('connect'),
    query:async(sql)=>{
      calls.push(sql.trim().split(/\s+/).slice(0,2).join(' '));
      let rows=[];
      if(sql.includes('current_database')) rows=[{db:t.database,login_role:t.role,active_role:t.role,branch:t.branch,endpoint:t.endpoint}];
      else if(sql.includes('SELECT purpose')) rows=[{purpose:'fictional-ovh-auth-durable-preprod',issuer:t.issuer,origin:t.origin,capture_domain:t.captureDomain,runtime_role:t.runtimeRole}];
      else if(sql.includes('SELECT name,')) rows=entriesOverride;
      else if(sql.includes(' AS managed')) rows=[scopes];
      else if(sql.includes(' AS populated')) rows=[{populated:swaps.populated??false}];
      else if(sql.includes(' AS links')) rows=[{marker:true,links:140,pending:140,hashes:false,roleswrite:false,signupwrite:false,...swaps}];
      else assert.ok(['BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY','ROLLBACK'].includes(sql));
      return {rows};
    }};
  return {client,calls};
}
test('distinguishes empty, complete, and approved signup grant, using only read-only SQL',async()=>{
  for(const mode of ['empty','complete','activated']){
    const {client,calls}=fixture({mode});
    const got=await state(client,t,mode,source,ledger);
    assert.equal(got.result,mode==='empty'?'seed-absent-empty':'verified-managed-seed');
    assert.equal(got.signupSqlOpen,mode==='empty'?undefined:mode==='activated');
    assert.equal(calls.at(-1),'ROLLBACK');
  }
});
test('refuses incorrect ledger, occupied scopes, mismatch in signup ACL, incomplete bindings, and excess ACLs',async()=>{
  for(const parameters of [
    {entriesOverride:entries.slice(1)}, {swaps:{populated:true}}, {swaps:{other:true}},
    {mode:'complete',swaps:{links:139}}, {mode:'complete',swaps:{hashes:true}}, {mode:'complete',swaps:{roleswrite:true}},
    {mode:'activated',swaps:{signupwrite:true}}, {mode:'activated',swaps:{signupread:false}}, {mode:'activated',swaps:{signup:1}},
  ]){
    const {client,calls}=fixture(parameters);
    await assert.rejects(state(client,t,parameters.mode??'empty',source,ledger));
    assert.equal(calls.at(-1),'ROLLBACK');
  }
});
