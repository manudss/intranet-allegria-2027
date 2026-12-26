import { createPublicKey, verify } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import http from 'node:http';

const issuer = 'https://ep-falling-boat-bhax47ko.neonauth.c-10.eu-central-1.aws.neon.tech/allegria_auth_preprod/auth';
const endpoint = 'ep-falling-boat-bhax47ko';
const project = 'alegria-ovh-preproduction-auth';
const domain = 'test.alegria2027.fr';
const path = '/_alegria-neon-preprod-verification';
const callback = 'https://test-intranet.alegria2027.fr/api/auth/test-account';
const label = 'neon-better-auth-';
const freshMs = 60_000;
const box = `[a-z0-9-]{1,42}@${domain.replaceAll('.', '\\.')}`;
const tester = new RegExp(`^recette-${box}$`);
const operator = `seed-operator@${domain}`;
const eventId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const segment = /^[A-Za-z0-9_-]+$/;
const response = (status, body) => ({ status, body });

export function makeCapture({ lookup, deliver, now = Date.now, allowBootstrapOperator = false }) {
  const pending = new Map();
  return async function handle(raw, h) {
    if (!Buffer.isBuffer(raw) || raw.length>16000) return response(413, {});
    const id = h[label+'event-id']; const kind = h[label+'event-type'];
    const timestamp = h[label+'timestamp']; const kid = h[label+'signature-kid'];
    const parts = (h[label+'signature'] ?? '').split('.');
    if (!eventId.test(id ?? '') || !/^\d{13}$/.test(timestamp ?? '') || Math.abs(now()-Number(timestamp))>freshMs ||
        !/^[a-zA-Z0-9_-]{8,128}$/.test(kid ?? '') || parts.length!==3 || parts[1]!=='' ||
        parts[0].length>600 || parts[2].length!==86 || !segment.test(parts[0]) || !segment.test(parts[2])) return response(401, {});
    let event;
    try {
      const head = JSON.parse(Buffer.from(parts[0],'base64url').toString());
      if (head.alg!=='EdDSA' || (head.kid!==undefined && head.kid!==kid) || head.crit!==undefined || head.b64!==undefined) return response(401,{});
      const key = await lookup(kid);
      const signed = Buffer.from(parts[0]+'.'+Buffer.from(timestamp+'.'+raw.toString('base64url')).toString('base64url'));
      if (!key || key.asymmetricKeyType!=='ed25519' || !verify(null,signed,key,Buffer.from(parts[2],'base64url'))) return response(401,{});
      event = JSON.parse(raw.toString());
    } catch { return response(401, {}); }
    if (event?.event_id!==id || event.event_type!==kind || event.context?.endpoint_id!==endpoint ||
        event.context.project_name!==project) return response(403,{});
    const email = event.user?.email;
    const allowed = typeof email==='string' && (tester.test(email) || (allowBootstrapOperator && email===operator));
    if (kind==='user.before_create') return response(200, allowed && event.event_data?.auth_provider==='credential' ?
      {allowed:true} : {allowed:false,error_code:'TEST_ADDRESS_REQUIRED',error_message:'Adresse fictive de recette requise.'});
    // Both delivery events must be subscribed, even though the only accepted delivery is the configured verification link.
    if (!allowed || kind!=='send.magic_link' || event.event_data?.link_type!=='email-verification') return response(403,{});
    let url;
    try { url = new URL(event.event_data.link_url); } catch { return response(400,{}); }
    const exact = new URL(issuer+'/verify-email');
    if (url.origin!==exact.origin || url.pathname!==exact.pathname || url.hash || url.username || url.password ||
        url.searchParams.getAll('token').length!==1 || !url.searchParams.get('token') ||
        url.searchParams.getAll('callbackURL').length!==1 || url.searchParams.get('callbackURL')!==callback ||
        [...url.searchParams.keys()].some(x=>!['token','callbackURL'].includes(x)) || url.href.length>3072) return response(400,{});
    for (const [k,v] of pending) if (v.until<now()) pending.delete(k);
    if (!pending.has(id)) {
      if (pending.size>=128) return response(429,{});
      const record = { until:now()+120000, delivery:Promise.resolve().then(()=>deliver(email,url.href,id)) };
      pending.set(id,record);
      record.delivery.catch(()=>{ if (pending.get(id)===record) pending.delete(id); });
    }
    try { await pending.get(id).delivery; return response(200,{allowed:true}); } catch { return response(503,{}); }
  };
}

function publicKeys() {
  let keys = new Map(), nextFetch = 0, inflight;
  return async (id) => {
    if (!inflight && Date.now()>=nextFetch && (!keys.has(id) || Date.now()>=nextFetch+270000)) {
      nextFetch=Date.now()+30000;
      inflight=fetch(issuer+'/.well-known/jwks.json',{redirect:'error',signal:AbortSignal.timeout(1500)}).then(async r=>{
        if (!r.ok) return;
        const data=await r.json(); if (!Array.isArray(data.keys) || data.keys.length>25) return;
        keys=new Map(data.keys.filter(k=>k.kty==='OKP'&&k.crv==='Ed25519'&&typeof k.kid==='string').map(k=>[k.kid,createPublicKey({key:k,format:'jwk'})]));
      }).catch(()=>{}).finally(()=>{inflight=undefined;});
    }
    await inflight;
    return keys.get(id);
  };
}

const smtpSender = (port) => async (email, link, id) => new Promise((resolve,reject)=>{
  const program = `import json,smtplib,sys\nfrom email.message import EmailMessage\ne,u,i,p=json.load(sys.stdin)\nm=EmailMessage()\nm['From']='preprod-verify@test.alegria2027.fr'\nm['To']=e\nm['Subject']='Alegria preprod : verification fictive'\nm['Message-ID']='<'+i+'@test.alegria2027.fr>'\nm.set_content('Compte de recette uniquement.\\n'+u+'\\n')\nwith smtplib.SMTP('127.0.0.1',p,timeout=2) as smtp:\n smtp.send_message(m,from_addr='preprod-verify@test.alegria2027.fr',to_addrs=[e])\n`;
  const child=spawn('/usr/bin/python3',['-I','-c',program],{stdio:['pipe','ignore','ignore'],timeout:2800});
  child.once('error',reject); child.stdin.on('error',reject);
  child.once('exit',code=>code===0?resolve():reject(new Error('capture unavailable')));
  child.stdin.end(JSON.stringify([email,link,id,port]));
});

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const port=Number(process.env.ALEGRIA_LOCAL_MAILPIT_SMTP_PORT);
  if (!Number.isInteger(port) || port<1024 || port>65535) throw new Error('Explicit local Mailpit SMTP port required');
  const handler=makeCapture({lookup:publicKeys(),deliver:smtpSender(port),allowBootstrapOperator:process.env.ALEGRIA_BOOTSTRAP_VERIFICATION==='true'});
  const server=http.createServer(async (req,res)=>{
    const end=(status,body)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(body));};
    if (req.method!=='POST'||req.url!==path) return end(404,{});
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type']??'')) return end(415,{});
    try {
      let size=0; const chunks=[];
      for await (const c of req) { size+=c.length; if(size>16000) return end(413,{}); chunks.push(c); }
      const out=await handler(Buffer.concat(chunks),req.headers);end(out.status,out.body);
    } catch { if (!res.headersSent) end(503,{}); }
  });
  server.headersTimeout=4000; server.requestTimeout=5000; server.maxHeadersCount=32;
  server.listen(18088,'127.0.0.1');
}
