import { pathToFileURL } from 'node:url';

const repo = 'manudss/intranet-allegria-2027';
const apiRoot = 'https://console.neon.tech/api/v2';
const safe = (condition, failure) => { if (!condition) throw new Error(failure); };
const exactBranch = /^br-[a-z0-9-]{1,60}$/;
const canonicalTime = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;
const gate = (env, now) => {
  const { GITHUB_REPOSITORY:r, GITHUB_REF:ref, GITHUB_SHA:sha, GITHUB_WORKFLOW_SHA:wsha, GITHUB_EVENT_NAME:event,
    GITHUB_RUN_ATTEMPT:attempt, NEON_API_KEY:key, NEON_PROJECT_ID:project, PREPROD_NEON_BRANCH_ID:branch,
    PREPROD_NEON_ENDPOINT_ID:endpoint, PREPROD_NEON_DATABASE:db, PROD_NEON_BRANCH_ID:prod,
    NEON_PREVIEW_TEMPLATE_BRANCH_ID:preview, APPROVED_PLAN_RUN_ID:run, PLAN_RUN_ID:requested,
    CONSOLE_PROOF_UTC:stamp, ARM_ACTION:armed, CLAIMED_ATTEMPT:claimed } = env;
  safe(r===repo && ref==='refs/heads/main' && /^[0-9a-f]{40}$/.test(sha) && sha===wsha && event==='workflow_dispatch' && attempt==='1' &&
    armed==='dedicated-preprod-auth-v1' && claimed==='yes' && /^[1-9][0-9]{0,20}$/.test(run) && run===requested &&
    canonicalTime.test(stamp) && Number.isFinite(Date.parse(stamp)) && now-Date.parse(stamp)>=0 && now-Date.parse(stamp)<=300000,
    'Manual run, reviewed source, fresh Console proof or exclusive attempt missing.');
  safe(key && /^[a-z0-9-]{1,60}$/.test(project) && [branch,prod,preview].every(x=>exactBranch.test(x)) && new Set([branch,prod,preview]).size===3 &&
    /^ep-[a-z0-9-]{1,60}$/.test(endpoint) && db==='allegria_auth_preprod', 'Dedicated target did not validate.');
  return {branch,project,endpoint,db};
};

// The injected transport enables fixture tests. No signup, email, SQL, SSH or app traffic.
export async function runContained(env, invoke, clock=Date.now) {
  const t=gate(env,clock());
  const target=`/projects/${t.project}/branches/${t.branch}`;
  const path=`${target}/auth`;
  async function read(suffix='') { return (await invoke('GET',path+suffix,undefined,[200])).data; }
  async function write(method,suffix,body,statuses=[200,204]) { return await invoke(method,path+suffix,body,statuses); }
  function stamp(auth) {
    safe(auth?.auth_provider==='better_auth' && auth.branch_id===t.branch && auth.db_name===t.db &&
      /^[a-zA-Z0-9_-]{12,100}$/.test(auth.auth_provider_project_id) && Number.isFinite(Date.parse(auth.created_at)), 'Integration identity differs.');
    let u;
    try { u=new URL(auth.base_url); } catch { throw new Error('Issuer is unreadable.'); }
    const prefix=t.endpoint+'.neonauth';
    safe(u.protocol==='https:' && ![u.username,u.password,u.search,u.hash,u.port].some(Boolean) && u.hostname.startsWith(prefix) &&
      /^(?:\.c-[0-9]+)?\.[a-z0-9-]+\.[a-z0-9-]+\.neon\.tech$/.test(u.hostname.slice(prefix.length)) &&
      u.pathname.replace(/\/$/,'')===`/${t.db}/auth`,'Issuer does not match dedicated compute and DB.');
    return [auth.auth_provider_project_id,u.href.replace(/\/$/,''),Date.parse(auth.created_at)];
  }
  const get=async(suffix,statuses=[200])=>invoke('GET',target+suffix,undefined,statuses);
  const { data:{branch:b} }=await get('');
  safe(b?.id===t.branch && b.project_id===t.project && b.name==='preproduction' && b.default===false, 'Wrong branch identity.');
  const { data:{endpoints:eps} }=await get('/endpoints');
  const writes=eps?.filter(e=>e.type==='read_write');
  safe(writes?.length===1 && writes[0].id===t.endpoint && writes[0].branch_id===t.branch,'Wrong endpoint identity.');
  const { data:{databases:dbs} }=await get('/databases');
  safe(dbs?.length===2 && ['neondb',t.db].every(name=>dbs.filter(d=>d.name===name && d.branch_id===t.branch).length===1), 'Wrong logical database inventory.');
  safe((await get('/auth',[200,404])).status===404, 'Auth already exists or is not verifiably off.');
  const started=clock();
  gate(env,started); // Console proof must remain fresh immediately before POST.
  let created;
  const within=()=>safe(clock()-started<=75000,'Containment deadline exceeded.');
  async function same() {
    const observed=stamp(await read());
    safe(observed.every((x,i)=>x===created[i]),'Integration changed; no further write.');
  }
  async function change(method,suffix,body){within(); await same(); within(); await write(method,suffix,body);}
  try {
    const response=(await write('POST','',{auth_provider:'better_auth',database_name:t.db},[201])).data;
    // GET, not assumed POST fields, binds branch, logical DB, timestamp and full issuer form.
    const observed=stamp(await read());
    safe(response?.auth_provider==='better_auth' && response.auth_provider_project_id===observed[0] &&
      typeof response.base_url==='string' && response.base_url.replace(/\/$/,'')===observed[1] &&
      observed[2]>=started-5000 && observed[2]<=clock()+5000,'Creation not independently attributable.');
    created=observed;
    await change('PATCH','/allow_localhost',{allow_localhost:false});
    await change('PATCH','/email_and_password',{enabled:false,disable_sign_up:true,send_verification_email_on_sign_up:false,send_verification_email_on_sign_in:false});
    await change('PATCH','/plugins/magic-link',{enabled:false,disable_sign_up:true,expires_in:5});
    const {providers}=await read('/oauth_providers');
    safe(Array.isArray(providers) && (providers.length===0 || (providers.length===1 && providers[0].id==='google' && providers[0].type==='shared')),
      'Unexpected OAuth providers.');
    if (providers.length===1) await change('DELETE','/oauth_providers/google',undefined);
    within();
    const [local,pw,plugins,oauth,domains,webhook]=await Promise.all(['/allow_localhost','/email_and_password','/plugins','/oauth_providers','/domains','/webhooks'].map(read));
    safe(local.allow_localhost===false && pw.enabled===false && pw.disable_sign_up===true &&
      pw.send_verification_email_on_sign_up===false && pw.send_verification_email_on_sign_in===false &&
      plugins.magic_link?.enabled===false && plugins.magic_link?.disable_sign_up===true && plugins.phone_number?.enabled!==true && plugins.oauth_provider?.enabled!==true &&
      oauth.providers?.length===0 && domains.domains?.length===0 && webhook.enabled===false,'Containment readback refused.');
    await same(); within();
    return 'Auth contained; no route, account, email or SMTP setting changed.';
  } catch {
    // Never try another POST, and never issue a branch-level DELETE for an unknown/replaced integration.
    if (!created) throw new Error('Auth creation may be ambiguous. No rerun; independent Console reconciliation required.');
    try {
      await same();
      await write('DELETE','',{delete_data:false});
      // DELETE acknowledgement + management readback, followed by another view in Console.
      safe((await get('/auth',[200,404])).status===404,'Auth stop readback differs.');
    } catch { throw new Error('Auth containment/stop uncertain. Keep routes closed; use independent Console immediately.'); }
    throw new Error('Auth stopped without data deletion by API; corroborate in Console. Never rerun this approval.');
  }
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const invoke=async(method,path,body,statuses)=>{
    const r=await fetch(apiRoot+path,{method,redirect:'error',signal:AbortSignal.timeout(6500),headers:{
      Authorization:`Bearer ${process.env.NEON_API_KEY}`,Accept:'application/json','Content-Type':'application/json'},
      ...(body===undefined?{}:{body:JSON.stringify(body)})});
    safe(statuses.includes(r.status),'Provider response refused.');
    return {status:r.status,data:([204,404].includes(r.status)||method==='DELETE'||method==='PATCH')?{}:await r.json()};
  };
  try { console.log(await runContained(process.env,invoke)); }
  catch(e) { console.error(e instanceof Error && /^(Auth |Manual |Dedicated |Wrong )/.test(e.message)?e.message:'Auth apply refused; reconcile before retry.'); process.exitCode=1; }
}
