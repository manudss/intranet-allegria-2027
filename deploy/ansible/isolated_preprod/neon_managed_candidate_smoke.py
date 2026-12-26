#!/usr/bin/env python3
"""Exercise both authenticated modes privately against only the pinned loopback candidate."""
import base64
import fcntl
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import ssl
import stat
import subprocess
import sys
import time
from urllib.parse import quote, urlencode

ROOT=Path('/opt/alegria-managed-neon-preprod')
MAILHOST='mailpit.alegria2027.fr'
HOSTS=('test-intranet.alegria2027.fr','test-m.alegria2027.fr','test-site.alegria2027.fr')
SOURCE='f1c6eea47853a43f847894715e83a71f70d83dca'
CADDY='b163869a6af00cfb5ef14207c47a161da4971c978c5336b62ea14c9da667b44c'
BASE='/api/auth/test-account'
EMAIL='validation.complete.2612-r92u@test.alegria2027.fr'
ADMIN='admin@test.alegria2027.fr'
PORT=18087


def need(v,reason):
    if not v: raise ValueError(reason)


def req(conn,m,path,headers=None,payload=None):
    try:
        conn.request(m,path,body=payload,headers=headers or {})
        with conn.getresponse() as r:
            body=r.read(400001);need(len(body)<=400000,'response_limit')
            return r.status, r.getheaders(), body
    finally:conn.close()


def call(host,path,params=None,cookie=None,method=None):
    headers={'Host':host,'Accept-Encoding':'identity','X-Forwarded-Proto':'https','Cache-Control':'no-store'}
    if cookie:headers['Cookie']=cookie
    if params is not None:
        headers.update({'Origin':'https://'+host,'Content-Type':'application/json' if path.startswith('/api/auth/') and not path.startswith(BASE) else 'application/x-www-form-urlencoded'})
    return req(http.client.HTTPConnection('127.0.0.1',PORT,timeout=12),method or ('POST' if params is not None else 'GET'),path,
        headers,(json.dumps(params).encode() if headers.get('Content-Type')=='application/json' else urlencode(params).encode()) if params is not None else None)


def mail(path,secret):
    token=base64.b64encode(('alegria-mail:'+secret).encode()).decode()
    status,_,body=req(http.client.HTTPSConnection(MAILHOST,443,timeout=10,context=ssl.create_default_context()),'GET',path,
        {'Authorization':'Basic '+token,'Accept':'application/json','Cache-Control':'no-store'})
    need(status==200,'mailpit_unavailable');return json.loads(body)


def search(secret):
    msgs=mail('/api/v1/search?'+urlencode({'query':'to:'+EMAIL}),secret)['messages']
    need(isinstance(msgs,list),'mailpit_schema'); return msgs


def session(resp):
    opts=[v for k,v in resp[1] if k.lower()=='set-cookie' and v.startswith('__Secure-neon-auth.session_token=')]
    need(len(opts)==1,'cookie_missing')
    parts=[v.strip() for v in opts[0].split(';')];flags={v.lower() for v in parts[1:]}
    need(not any(v.startswith('domain=') for v in flags) and {'secure','httponly','path=/','samesite=strict'}<=flags,'cookie_scope')
    need(re.fullmatch(r'__Secure-neon-auth\.session_token=[^\s;]{16,4096}',parts[0]),'cookie_shape')
    return parts[0]


def json_body(resp):
    return json.loads(resp[2])


def encryption(p):
    key=ROOT/'smoke-transport.pem'; st=key.lstat();need(stat.S_ISREG(st.st_mode) and st.st_uid==st.st_gid==0 and stat.S_IMODE(st.st_mode)==0o600,'key_perms')
    def openssl(*x, input_buf=None):
        return subprocess.run(['/usr/bin/openssl',*x],input=input_buf,capture_output=True,check=True,timeout=12).stdout
    encoded=p.read_bytes().strip();need(len(encoded)==512,'cipher_format')
    cipher=base64.b64decode(encoded,validate=True);need(len(cipher)==384,'cipher_size')
    pub=openssl('pkey','-in',str(key),'-pubout','-outform','DER')
    need(hashlib.sha256(pub).hexdigest()==sys.argv[2] and re.fullmatch(r'[a-f0-9]{64}',sys.argv[2]),'transport_fingerprint')
    label=b'alegria-managed-preprod-smoke-v1'.hex()
    v,ts,email,demo,mailpw=openssl('pkeyutl','-decrypt','-inkey',str(key),'-pkeyopt','rsa_padding_mode:oaep',
        '-pkeyopt','rsa_oaep_md:sha256','-pkeyopt','rsa_mgf1_md:sha256','-pkeyopt','rsa_oaep_label:'+label,input_buf=cipher).decode('ascii').split('\t')
    need(v=='v1' and email==EMAIL and ts.isdecimal() and 0<=int(time.time())-int(ts)<=1800 and
        re.fullmatch(r'[A-Za-z0-9]{24,128}',demo) and 12<=len(mailpw)<=128 and '\r' not in mailpw and '\n' not in mailpw,'credential_shape')
    return key,demo,mailpw


def write(p,obj):
    fd=os.open(p,os.O_CREAT|os.O_WRONLY|os.O_EXCL|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'w') as f:json.dump(obj,f);f.flush();os.fsync(f.fileno())


def main():
    os.umask(0o077);need(os.geteuid()==0 and len(sys.argv)==3,'reviewed_context')
    done=ROOT/'candidate.complete.json';st=done.lstat();need(stat.S_ISREG(st.st_mode) and st.st_uid==st.st_gid==0 and stat.S_IMODE(st.st_mode)==0o600,'root_receipt')
    raw=done.read_bytes();source=json.loads(raw);need(source['source']==SOURCE and source['port']==PORT and source['stage_completed'] is True,'candidate_wrong')
    edge=lambda: hashlib.sha256(Path('/etc/caddy/Caddyfile').read_bytes()).hexdigest()==CADDY
    with os.fdopen(os.open(ROOT/'.deploy.lock',os.O_RDONLY|os.O_NOFOLLOW)) as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        need(edge() and all(not os.path.lexists(ROOT/p) for p in ('smoke.intent.json','smoke.complete.json')),'already_armed_or_route_changed')
        key,demo,mp=encryption(Path(sys.argv[1]));need(not search(mp),'mail_exists')
        need(all(call(h,'/health')[0]==200 for h in HOSTS),'candidate_health')
        # Test existing logins independently on the three hosts, before the new account write.
        seen=set()
        for h in HOSTS:
            login=call(h,'/api/auth/login',{'email':ADMIN,'password':demo}); need(login[0] in (200,201),'demo_login')
            cookie=session(login);need(cookie not in seen,'same_tokens_on_distinct_hosts');seen.add(cookie)
            try:
                mine=call(h,'/api/users/me',cookie=cookie); need(mine[0]==200,'demo_profile_http');profile=json_body(mine)
                need(profile.get('email')==ADMIN and 'ADMIN' in profile.get('roles',[]),'demo_role')
                need(call(h,'/api/program/days/2027-07-01',cookie=cookie)[0]==200,'demo_business_access')
            finally: need(call(h,'/api/auth/logout',{},cookie)[0] in (200,201,204),'demo_logout')
        h=HOSTS[0]
        write(ROOT/'smoke.intent.json',{'source':SOURCE,'recipient':EMAIL,'candidateSha256':hashlib.sha256(raw).hexdigest(),'at':int(time.time())})
        key.unlink()
        form=call(h,BASE); need(form[0]==200 and b'@test.alegria2027.fr' in form[2],'domain_form')
        response=call(h,BASE+'/signup',{'email':EMAIL,'password':demo});need(response[0]==303,'whole_domain_signup')
        need(not any(k.lower()=='set-cookie' and v.startswith('__Secure-neon-auth.session_token=') for k,v in response[1]),'automatic_session')
        need(call(h,BASE+'/login',{'email':EMAIL,'password':demo})[0]==401,'unverified_login')
        deadline=time.monotonic()+15;rows=search(mp)
        while not rows and time.monotonic()<deadline:
            time.sleep(2);rows=search(mp)
        need(len(rows)==1,'exactly_one_mail')
        mid=rows[0]['ID'];need(re.fullmatch(r'[a-zA-Z0-9._@-]{8,200}',mid),'mail_id')
        msg=mail('/api/v1/message/'+quote(mid,safe=''),mp);need(msg.get('Subject')=='Alegria preprod : verification fictive','message_subject')
        need([x['Address'] for x in msg.get('To',[])]==[EMAIL],'exact_mail_recipient')
        otp=re.findall(r'(?m)^Code de verification : ([0-9]{6})\r?$',msg.get('Text',''));need(len(otp)==1,'mail_code_shape')
        check=call(h,BASE+'/verify',{'email':EMAIL,'otp':otp[0]});need(check[0]==303,'verify_otp')
        login=call(h,BASE+'/login',{'email':EMAIL,'password':demo});need(login[0]==303,'verified_login');cookie=session(login)
        try:
            me=call(h,'/api/users/me',cookie=cookie);need(me[0]==200,'roleless_profile_http');data=json_body(me)
            need(data.get('email')==EMAIL and data.get('roles')==[],'roleless_profile')
            need(call(h,'/api/program/days/2027-07-01',cookie=cookie)[0]==403,'roleless_program_denial')
            need(call(h,'/api/users',cookie=cookie)[0]==403,'roleless_admin_denial')
        finally: need(call(h,BASE+'/logout',{},cookie)[0]==303,'roleless_logout')
        need(call(h,'/api/users/me',cookie=cookie)[0]==401 and edge(),'logout_or_edge')
        proof={'schema':'alegria-edge-better-auth-proof-v1','source_sha':SOURCE,'port':PORT,'origins':['https://'+x for x in HOSTS],
            'verified_email_accounts':True,'separate_host_cookies':True,'issuer_bound':True,'local_candidate_receipt_sha256':hashlib.sha256(raw).hexdigest()}
        write(ROOT/'smoke.complete.json',proof)
        print(json.dumps({'result':'private-domain-signup-mailpit-verified','seededAdminLoginHosts':3,'newNoPrefixSignup':True,
            'mailpitMessages':1,'otpVerified':True,'businessAccessDenied':True,'sessionsClosed':True,'edgeChanged':False}))


if __name__=='__main__':
    try:main()
    except ValueError as err:
        msg=str(err);raise SystemExit('Private verification stopped at '+(msg if re.fullmatch(r'[a-z_]+',msg) else 'protected_validation')+'; reconcile before any replay.') from None
    except (KeyError,OSError,TypeError,subprocess.SubprocessError,http.client.HTTPException):
        raise SystemExit('Private verification did not confirm the protected state. Do not replay a possible signup.') from None
