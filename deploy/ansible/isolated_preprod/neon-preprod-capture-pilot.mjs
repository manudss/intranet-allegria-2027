import { createPublicKey, verify } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import net from 'node:net';
import tls from 'node:tls';
import { once } from 'node:events';
import http from 'node:http';

const issuer = 'https://ep-falling-boat-bhax47ko.neonauth.c-10.eu-central-1.aws.neon.tech/allegria_auth_preprod/auth';
const endpoint = 'ep-falling-boat-bhax47ko';
const project = 'alegria-ovh-preproduction-auth';
const domain = 'test.alegria2027.fr';
const path = '/_alegria-neon-preprod-verification';
const callback = 'https://test-intranet.alegria2027.fr/api/auth/test-account';
const label = 'neon-better-auth-';
const freshMs = 60_000;
const preverifiedPilot='pilot-seed-2612-m84r@test.alegria2027.fr';
const pilotWindowEnd=1798295652000;
const box = `[a-z0-9-]{1,42}@${domain.replaceAll('.', '\\.')}`;
const tester = new RegExp(`^recette-${box}$`);
const operator = `seed-operator@${domain}`;
const eventId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const segment = /^[A-Za-z0-9_-]+$/;
const response = (status, body) => ({ status, body });

export function makeCapture({ lookup, deliver, now = Date.now, allowBootstrapOperator = false, pilotDeadline = pilotWindowEnd }) {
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
    const pilotAllowed = now()<pilotDeadline && email===preverifiedPilot && event.user?.email_verified===true &&
      (event.user?.role===undefined || event.user.role==='user');
    if (kind==='user.before_create') return response(200, (allowed || pilotAllowed) && event.event_data?.auth_provider==='credential' ?
      {allowed:true} : {allowed:false,error_code:'TEST_ADDRESS_REQUIRED',error_message:'Adresse fictive de recette requise.'});
    if (!allowed) return response(403,{});
    let message;
    if (kind==='send.otp' && event.event_data?.otp_type==='email-verification' &&
        (!event.event_data.delivery_preference || event.event_data.delivery_preference==='email')) {
      const code=event.event_data.otp_code;
      const expiry=Date.parse(event.event_data.expires_at ?? '');
      if (typeof code!=='string' || !/^[0-9]{6}$/.test(code) || !(expiry>now() && expiry<=now()+360000)) return response(400,{});
      message=`Code de verification : ${code}`;
    } else if (kind==='send.magic_link' && event.event_data?.link_type==='email-verification') {
      let url;
      try { url = new URL(event.event_data.link_url); } catch { return response(400,{}); }
      const exact = new URL(issuer+'/verify-email');
      if (url.origin!==exact.origin || url.pathname!==exact.pathname || url.hash || url.username || url.password ||
          url.searchParams.getAll('token').length!==1 || !url.searchParams.get('token') ||
          url.searchParams.getAll('callbackURL').length!==1 || url.searchParams.get('callbackURL')!==callback ||
          [...url.searchParams.keys()].some(x=>!['token','callbackURL'].includes(x)) || url.href.length>3072) return response(400,{});
      message=url.href;
    } else return response(403,{});
    for (const [k,v] of pending) if (v.until<now()) pending.delete(k);
    if (!pending.has(id)) {
      if (pending.size>=128) return response(429,{});
      const record = { until:now()+120000, delivery:Promise.resolve().then(()=>deliver(email,message,id)) };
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

async function localMailpit(email,message,id) {
  const socket=net.createConnection({host:'127.0.0.1',port:1026});
  socket.on('error',()=>{});
  let channel=socket;
  const deadline=setTimeout(()=>channel.destroy(new Error('SMTP deadline')),3000);
  const readReply=(stream)=>new Promise((resolve,reject)=>{
    let raw='';
    const cleanup=()=>{stream.off('data',data);stream.off('error',fail);stream.off('close',fail);};
    const fail=()=>{cleanup();reject(new Error('Mailpit unavailable'));};
    const data=(buffer)=>{
      raw+=buffer.toString('ascii'); if(raw.length>8192) return fail();
      const lines=raw.split('\r\n');
      if(lines.length>1 && lines.at(-1)==='' && /^\d{3} /.test(lines.at(-2))) {
        cleanup(); resolve({code:lines.at(-2).slice(0,3),lines});
      }
    };
    stream.on('data',data);stream.once('error',fail);stream.once('close',fail);
  });
  const command=async (text,code)=>{
    const next=readReply(channel);channel.write(text+'\r\n');
    const reply=await next;if(reply.code!==code) throw new Error('Mailpit declined');return reply;
  };
  try {
    if((await readReply(channel)).code!=='220') throw new Error('Mailpit greeting absent');
    const hello=await command('EHLO verification.test.alegria2027.fr','250');
    if(!hello.lines.some(line=>/^250[ -]STARTTLS$/i.test(line))) throw new Error('Local STARTTLS absent');
    await command('STARTTLS','220');
    channel=tls.connect({socket,servername:'mailpit.alegria2027.fr',rejectUnauthorized:true,minVersion:'TLSv1.2'});
    channel.on('error',()=>{});
    await once(channel,'secureConnect');
    await command('EHLO verification.test.alegria2027.fr','250');
    await command(`MAIL FROM:<preprod-verify@${domain}>`,'250');
    await command(`RCPT TO:<${email}>`,'250');
    await command('DATA','354');
    const body=Buffer.from('Compte de recette uniquement.\r\n'+message+'\r\n').toString('base64').match(/.{1,76}/g).join('\r\n');
    await command([
      `From: preprod-verify@${domain}`,`To: ${email}`,'Subject: Alegria preprod : verification fictive',
      `Message-ID: <${id}@${domain}>`,'MIME-Version: 1.0','Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64','',body,'.',
    ].join('\r\n'),'250');
  } finally { clearTimeout(deadline);channel.destroy();socket.destroy(); }
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const handler=makeCapture({lookup:publicKeys(),deliver:localMailpit,allowBootstrapOperator:process.env.ALEGRIA_BOOTSTRAP_VERIFICATION==='true'});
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
