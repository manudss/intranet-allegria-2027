import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { provisionFirstAdmin } from './neon_prod_first_admin_tx.mjs';
const require = createRequire(import.meta.url);
const { Client } = require('pg');
let email;
const issuer = 'https://ep-gentle-dawn-bhqub7pb.neonauth.c-10.eu-central-1.aws.neon.tech/neondb/auth';
const core = 'http://127.0.0.1:18090';
const intranet = 'https://intranet.alegria2027.fr';
const mobile = 'https://m.alegria2027.fr';
const expected = {issuer,branch:'br-quiet-bird-bh6oi4qg',endpoint:'ep-gentle-dawn-bhqub7pb',database:'neondb',migrator:'alegria_newprod_migrate'};
const ensure = (condition) => { if (!condition) throw new Error('first admin check failed'); };
const safeStatus = (...args) => console.log(...args);
function cookie(response, app=false) {
  const headers=response.headers.getSetCookie().filter(v=>v.startsWith('__Secure-neon-auth.session_token='));
  ensure(headers.length===1);
  const [pair,...attributes]=headers[0].split(';').map(x=>x.trim());
  ensure(/^__Secure-neon-auth\.session_token=[\x21-\x7e]+$/.test(pair));
  if (app) ensure(['path=/','httponly','secure','samesite=strict'].every(k=>attributes.some(v=>v.toLowerCase()===k)) && !attributes.some(v=>/^domain=/i.test(v)));
  return pair;
}
async function request(base,path,origin,{body,session}={}) {
  ensure(path.startsWith('/') && !path.includes('..'));
  return fetch(base+path,{method:body?'POST':'GET',headers:{origin,accept:'application/json',...(body?{'content-type':'application/json'}:{}),...(session?{cookie:session}:{})},body:body?JSON.stringify(body):undefined,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)});
}
function decodeUser(data) {
  const u=data?.user;
  ensure(u?.email===email && u.emailVerified===true && typeof u.id==='string' && /^[\x21-\x7e]{1,128}$/.test(u.id));
  return u;
}
function target() {
  const uri=new URL(process.env.DATABASE_URL??'');
  ensure(uri.protocol==='postgresql:' && uri.hostname==='ep-gentle-dawn-bhqub7pb.c-10.eu-central-1.aws.neon.tech' && uri.username===expected.migrator && uri.password && (!uri.port||uri.port==='5432') && uri.pathname==='/neondb' && uri.search==='?sslmode=verify-full' && !uri.hash);
  return uri.href;
}
async function main() {
  const [address,password,extra]=readFileSync(0,'utf8').trim().split('\n');
  ensure(extra===undefined && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) && address===address.toLowerCase() && address.length<=100 && /^[\x21-\x7e]{8,128}$/.test(password));
  email=address;
  const health=await request(core,'/health',intranet);
  ensure(health.status===200 && (await health.json()).database==='up');
  const client=new Client({connectionString:target(),connectionTimeoutMillis:10000,statement_timeout:10000});
  const signIn=await request(issuer,'/sign-in/email',intranet,{body:{email,password}});
  ensure(signIn.ok);
  const login=decodeUser(await signIn.json());
  const providerSession=cookie(signIn);
  let begun=false;
  let adminId;
  try {
    const verified=await request(issuer,'/get-session?disableCookieCache=true',intranet,{session:providerSession});
    ensure(verified.ok);
    const live=await verified.json();
    const u=decodeUser(live);
    ensure(u.id===login.id && live.session?.userId===u.id);
    await client.connect();
    ensure(client.connection.stream?.encrypted===true && client.connection.stream?.authorized===true);
    await client.query('BEGIN');
    begun=true;
    adminId=await provisionFirstAdmin(client,{...expected,email},{subject:u.id,issuer,email,emailVerified:u.emailVerified});
    ensure((await client.query('COMMIT')).command==='COMMIT');
    begun=false;
    safeStatus('First verified application ADMIN committed. No provider administrator permission changed.');
  } finally {
    if(begun) await client.query('ROLLBACK').catch(()=>undefined);
    await client.end().catch(()=>undefined);
    const signedOut=await request(issuer,'/sign-out',intranet,{body:{},session:providerSession});
    ensure(signedOut.ok);
  }
  for (const origin of [intranet,mobile]) {
    const r=await request(core,'/api/auth/login',origin,{body:{email,password}});
    ensure(r.status===200);
    const loginData=await r.json();
    const session=cookie(r,true);
    try {
      ensure(!('accessToken' in loginData) && loginData.user?.id===adminId);
      const me=await request(core,'/api/users/me',origin,{session});
      ensure(me.status===200);
      const account=await me.json();
      ensure(account.email===email && account.id===adminId && JSON.stringify(account.roles)==='["ADMIN"]');
    } finally {
      const bye=await request(core,'/api/auth/logout',origin,{body:{},session});
      ensure(bye.status===204 && bye.headers.getSetCookie().some(v=>v.startsWith('__Secure-neon-auth.session_token=;') && /max-age=0/i.test(v)));
    }
    const gone=await request(core,'/api/users/me',origin,{session});
    ensure([401,403].includes(gone.status));
  }
  safeStatus('Intranet and mobile origins: managed login, strict cookie, ADMIN session and effective logout verified on loopback.');
}
main().catch(()=>{console.error('First ADMIN private operation stopped. Reconcile stage and user state before repeating.');process.exitCode=1;});
