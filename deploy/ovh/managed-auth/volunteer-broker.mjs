// Exclusively reachable through the app's mounted Unix socket; never a network listener.
import { createServer } from 'node:http';
import { chmodSync, lstatSync, unlinkSync } from 'node:fs';
import { createConnection } from 'node:net';
import { fileURLToPath } from 'node:url';
const ISSUER='https://ep-falling-boat-bhax47ko.neonauth.c-10.eu-central-1.aws.neon.tech/allegria_auth_preprod/auth';
const ORIGIN='https://test-intranet.alegria2027.fr';
const DOMAIN='test.alegria2027.fr';
const SOCKET='/run/alegria-volunteer/provision.sock';
const atoms=String.raw`[a-z0-9!#$%&'*+/=?^_\x60{|}~-]+`;
const local=new RegExp(String.raw`^${atoms}(?:\.${atoms})*$`);
export function validEmail(email){
  if(typeof email!=='string'||email.length>254)return false;
  const [l,d,...xs]=email.split('@');return l.length<=64&&local.test(l)&&d===DOMAIN&&xs.length===0;
}
function onlySession(headers){
  const c=headers.getSetCookie().map(entry=>entry.split(';',1)[0]).filter(v=>/^__Secure-neon-auth\.session_token=[^;\s]+$/.test(v));
  return c.length===1?c[0]:null;
}
export function provisioner({account,secret,call=fetch}) {
  if(!validEmail(account)||typeof secret!=='string'||secret.length<24) throw Error('Missing dedicated broker identity.');
  let active=false;
  const post=(path,body,cookie)=>call(`${ISSUER}/${path}`,{method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(6500),
    headers:{origin:ORIGIN,'content-type':'application/json',accept:'application/json',...(cookie?{cookie}:{})},body:JSON.stringify(body)});
  return async (input) => {
    if(!input||typeof input!=='object'||Object.keys(input).sort().join()!=='email,password'||!validEmail(input.email)||
      input.email===account||typeof input.password!=='string'||!/^[A-Za-z0-9_-]{24,64}$/.test(input.password)) return {status:400};
    if(active)return {status:429};
    active=true;let session;
    try {
      const auth=await post('sign-in/email',{email:account,password:secret});
      if(!auth.ok||!(session=onlySession(auth.headers)))return {status:503};
      const authUser=(await auth.json()).user;
      if(authUser?.email!==account||authUser.emailVerified!==true||authUser.role!=='admin')return {status:503};
      const r=await post('admin/create-user',{email:input.email,password:input.password,name:input.email,
        role:'user',data:{emailVerified:true}},session);
      const out=await r.json();
      if(r.status===409||['USER_ALREADY_EXISTS','USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL'].includes(out?.code))return {status:409};
      const u=out?.user;
      if(!r.ok||u?.email!==input.email||u.emailVerified!==true||u.role!=='user'||
        typeof u.id!=='string'||!/^[a-zA-Z0-9_-]{10,128}$/.test(u.id))return {status:503};
      return {status:201,body:{email:u.email,subject:u.id,emailVerified:true,role:'user'}};
    }catch{return {status:503};}
    finally{
      if(session)await post('sign-out',{},session).catch(()=>undefined);
      active=false;
    }
  };
}
export async function enroll(input, {run,sql}) {
  if(!input||typeof input!=='object'||Object.keys(input).sort().join()!=='actorId,email,firstName,lastName,password,phone'||
    !Number.isSafeInteger(input.actorId)||input.actorId<1||!validEmail(input.email)||
    ![input.firstName,input.lastName].every(v=>typeof v==='string'&&v.length>0&&v.length<=120&&v.trim()===v)||
    (input.phone!==null&&(typeof input.phone!=='string'||input.phone.length>40||input.phone.trim()!==input.phone)))return {status:400};
  try {
    const before=await sql('SELECT public.ovh_can_add_managed_volunteer($1,$2) AS ok',[input.actorId,input.email]);
    if(before.rows.length!==1||before.rows[0].ok!==true)return {status:409};
    const auth=await run({email:input.email,password:input.password});
    if(auth.status!==201)return auth;
    // Provider and PostgreSQL do not share a transaction. Never bind a duplicate from an ambiguous outcome.
    const r=await sql('SELECT * FROM public.ovh_add_managed_volunteer($1,$2,$3,$4,$5,$6)',
      [input.actorId,input.firstName,input.lastName,input.email,input.phone,auth.body.subject]);
    if(r.rows.length!==1||!Number.isSafeInteger(r.rows[0].volunteer_id)||!Number.isSafeInteger(r.rows[0].user_id))return {status:503};
    return {status:201,body:{email:auth.body.email,emailVerified:true,role:'user',
      volunteerId:r.rows[0].volunteer_id,userId:r.rows[0].user_id}};
  }catch{return {status:503};}
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
  const run=provisioner({account:process.env.OVH_VOLUNTEER_PROVIDER_USER,secret:process.env.OVH_VOLUNTEER_PROVIDER_SECRET});
  const dsn=new URL(process.env.OVH_VOLUNTEER_DATABASE_URL??'');
  if(dsn.protocol!=='postgresql:'||dsn.hostname!=='ep-falling-boat-bhax47ko-pooler.c-10.eu-central-1.aws.neon.tech'||
    dsn.pathname!=='/allegria_auth_preprod'||dsn.username!=='alegria_auth_preprod_volunteer'||!dsn.password||
    (dsn.port&&dsn.port!=='5432')||dsn.search!=='?sslmode=verify-full'||dsn.hash)throw Error('Broker database target refused.');
  // Avoid letting the DSN's SSL option override the explicit trust policy in pg.
  dsn.search='';
  const {Pool}=await import('pg');
  const db=new Pool({connectionString:dsn.href,ssl:{rejectUnauthorized:true},max:2,connectionTimeoutMillis:2500,query_timeout:2500});
  db.on('error',()=>undefined);
  const dir=lstatSync('/run/alegria-volunteer');
  if(!dir.isDirectory()||dir.uid!==process.getuid()||(dir.mode&0o022)!==0)throw Error('Unsafe socket directory.');
  const stale=lstatSync(SOCKET,{throwIfNoEntry:false});
  if(stale){
    if(!stale.isSocket()||stale.uid!==process.getuid())throw Error('Unknown socket path.');
    const refused=await new Promise((resolve)=>{
      const c=createConnection(SOCKET,()=>{c.destroy();resolve(false);});
      c.setTimeout(1200,()=>{c.destroy();resolve(false);});
      c.on('error',(e)=>resolve(e.code==='ECONNREFUSED'));
    });
    const same=lstatSync(SOCKET,{throwIfNoEntry:false});
    if(!refused||same?.ino!==stale.ino||same?.dev!==stale.dev)throw Error('Broker socket is already active or changed.');
    unlinkSync(SOCKET);
  }
  process.umask(0o117);
  const srv=createServer(async(req,res)=>{
    const end=(status,body={})=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(body));};
    if(req.method!=='POST'||req.url!=='/provision-volunteer')return end(404);
    if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']??''))return end(415);
    try{
      let bytes=0;const chunks=[];
      for await(const chunk of req){bytes+=chunk.length;if(bytes>1536)return end(413);chunks.push(chunk);}
      const out=await enroll(JSON.parse(Buffer.concat(chunks).toString()),{run,sql:(...args)=>db.query(...args)});end(out.status,out.body);
    }catch{if(!res.headersSent)end(400);}
  });
  srv.maxHeadersCount=16;srv.headersTimeout=3000;srv.requestTimeout=5000;
  srv.listen(SOCKET,()=>chmodSync(SOCKET,0o660));
  process.once('SIGTERM',()=>{srv.close(()=>{void db.end();});});
}
