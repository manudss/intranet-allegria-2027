import {readFileSync} from 'node:fs';
const root='http://127.0.0.1:18090', name='__Secure-neon-auth.session_token';
const [email,password,extra]=readFileSync(0,'utf8').trim().split('\n');
const pass=(x)=>{if(!x) throw new Error('admin smoke failed');};
const emit=(site,step,code)=>console.log(`FIRST_ADMIN_SMOKE ${site} ${step} ${code}`);
const req=(route,origin,opts={})=>fetch(root+route,{method:opts.body?'POST':'GET',headers:{origin,accept:'application/json',...(opts.body?{'content-type':'application/json'}:{}),...(opts.session?{cookie:opts.session}:{})},body:opts.body?JSON.stringify(opts.body):undefined,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000)});
let seenId;
async function run() {
  pass(email==='emmanuel+alegria@dss.name' && /^[\x21-\x7e]{8,128}$/.test(password) && extra===undefined);
  for(const [site,origin] of Object.entries({intranet:'https://intranet.alegria2027.fr',mobile:'https://m.alegria2027.fr'})) {
    let session='';
    try {
      const login=await req('/api/auth/login',origin,{body:{email,password}});
      emit(site,'login',login.status); pass(login.status===200);
      const matches=login.headers.getSetCookie().filter(x=>x.startsWith(name+'='));
      const [value='',...attributes]=(matches[0]??'').split(';').map(x=>x.trim());
      if(value.startsWith(name+'=')&&/^[\x21-\x7e]+$/.test(value)) session=value;
      const strict=matches.length===1 && session.length>name.length+1 && ['path=/','httponly','secure','samesite=strict'].every(x=>attributes.some(y=>y.toLowerCase()===x)) && !attributes.some(x=>/^domain=/i.test(x));
      emit(site,'strict_cookie',+strict); pass(strict);
      const payload=await login.json(), u=payload?.user;
      const admin=Number.isSafeInteger(u?.id)&&u.id>0&&u.email===email&&JSON.stringify(u.roles)==='["ADMIN"]'&&!('accessToken' in payload)&&(seenId===undefined||seenId===u.id);
      emit(site,'login_admin',+admin); pass(admin); seenId=u.id;
      const me=await req('/api/users/me',origin,{session});
      emit(site,'profile',me.status); pass(me.status===200);
      const v=await me.json();
      const profile=v.id===u.id&&v.email===email&&JSON.stringify(v.roles)==='["ADMIN"]';
      emit(site,'profile_admin',+profile); pass(profile);
    } finally {
      if(session){
        const log=await req('/api/auth/logout',origin,{body:{},session});
        emit(site,'logout',log.status);
        const cleared=log.headers.getSetCookie().some(x=>x.startsWith(name+'=;')&&/max-age=0/i.test(x));
        emit(site,'logout_cookie',+cleared); pass(log.status===204&&cleared);
        const after=await req('/api/users/me',origin,{session});
        emit(site,'post_logout',after.status); pass([401,403].includes(after.status));
      }
    }
  }
}
run().catch(()=>{process.exitCode=1});
