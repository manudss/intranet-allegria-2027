'use strict';
const { createHash }=require('node:crypto');
const { Client }=require('pg');
const {inputs,verifyMarker,verifySession}=require('./check-database-readonly.cjs');
const need=(ok)=>{if(!ok)throw Error('volunteer ledger');};
const digest=(v)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const migration={name:'OvhManagedVolunteerAccounts1792130000000',timestamp:'1792130000000'};
async function main(){
  const [base,phase,...extra]=process.argv.slice(2);
  need(extra.length===0&&['before','after'].includes(phase)&&/^[a-f0-9]{64}$/.test(base));
  const t=inputs(process.env,'after-migration');
  need(t.database==='allegria_auth_preprod'&&t.branch==='br-shy-tooth-bhi2mm60'&&t.endpoint==='ep-falling-boat-bhax47ko');
  const client=new Client({connectionString:t.uri,connectionTimeoutMillis:9000,query_timeout:12000});
  await client.connect();await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY');
  try {
    const db=await client.query(`SELECT current_database() AS db,session_user AS login_role,current_user AS active_role,
      current_setting('neon.branch_id',true) AS branch,current_setting('neon.endpoint_id',true) AS endpoint`);
    verifySession(db.rows[0],client.connection.stream,t);
    const marker=await client.query('SELECT purpose,issuer,origin,capture_domain,runtime_role FROM public.ovh_neon_auth_durable_target WHERE singleton');
    verifyMarker(marker.rows,t);
    const ledger=(await client.query('SELECT name,"timestamp"::text AS timestamp FROM public.migrations ORDER BY id')).rows;
    need(ledger.length===(phase==='before'?54:55)&&digest(ledger.slice(0,54))===base);
    if(phase==='after')need(ledger[54].name===migration.name&&ledger[54].timestamp===migration.timestamp);
    const roster=(await client.query(`SELECT b.email,b.subject FROM public.ovh_managed_demo_seed s
       JOIN public.ovh_managed_demo_accounts b ON b.seed=s.singleton
       JOIN public.ovh_managed_demo_pending p ON p.email=b.email AND p.subject=b.subject
       JOIN public.users u ON u.id=b.user_id AND u.email=b.email AND u.neon_auth_id=b.subject AND u."isActive"
       WHERE s.status='complete' AND s.ledger_sha256=$1 AND s.issuer=$2 AND s.origin=$3 AND s.capture_domain=$4`,
       [base,t.issuer,t.origin,t.captureDomain])).rows;
    roster.sort((a,b)=>a.email<b.email?-1:a.email>b.email?1:0);
    const rosterSha=digest(roster.map(x=>[x.email,x.subject]));
    need(roster.length===140&&rosterSha==='27e8de0216f06b20ba75b77554b34674dc05034dc89891324b620be005dcd129');
    const [caps]=(await client.query(`SELECT has_schema_privilege($1,'public','USAGE') AS usage,
      has_table_privilege($1,'public.users','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES') AS broad,
      pg_has_role($1,'neon_superuser','MEMBER') AS neonadmin,
      to_regclass('public.ovh_managed_volunteer_accounts') IS NOT NULL AS ready`,['alegria_auth_preprod_volunteer'])).rows;
    need(caps.usage===true&&caps.broad===false&&caps.neonadmin===false&&caps.ready===(phase==='after'));
    if(phase==='after'){
      const [grant]=(await client.query(`SELECT has_function_privilege($1,'public.ovh_add_managed_volunteer(integer,text,text,text,text,text)','EXECUTE') AS broker,
        has_function_privilege($2,'public.ovh_add_managed_volunteer(integer,text,text,text,text,text)','EXECUTE') AS app`,['alegria_auth_preprod_volunteer',t.runtimeRole])).rows;
      need(grant.broker===true&&grant.app===true);
    }
    const pending=phase==='before'?[migration]:[];
    return {ledger:digest(ledger),after:digest([...ledger,...pending]),pending,seeded:roster.length,roster:rosterSha,target:'dedicated-verified'};
  }finally{await client.query('ROLLBACK');await client.end();}
}
main().then(r=>console.log(JSON.stringify(r))).catch(()=>{console.error('Managed roster and ledger not verified.');process.exitCode=1;});
