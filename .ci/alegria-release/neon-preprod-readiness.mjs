// Read-only release gate using the existing GitHub management key. Never print provider bodies.
import {pathToFileURL} from 'node:url';
const endpointPattern = /^ep-[a-z0-9-]{1,60}$/;
const branchPattern = /^br-[a-z0-9-]{1,60}$/;
const idPattern = /^[a-z0-9-]{1,64}$/;
const dbNamePattern = /^[a-z][a-z0-9_]{0,62}$/;
const root = 'https://console.neon.tech/api/v2';
function check(value, why) { if (!value) throw new Error(why); }
export async function verifyPreprod(environment, transport=fetch, {planOnly=false}={}) {
  const {NEON_API_KEY:key, NEON_PROJECT_ID:project, PREPROD_NEON_BRANCH_ID:branch,
    PREPROD_NEON_ENDPOINT_ID:endpoint, PREPROD_NEON_DATABASE:database,
    PROD_NEON_BRANCH_ID:prod, NEON_PREVIEW_TEMPLATE_BRANCH_ID:preview} = environment;
  check(key && idPattern.test(project ?? '') && [branch, prod, preview].every(x=>branchPattern.test(x ?? '')) &&
    new Set([branch,prod,preview]).size===3 && endpointPattern.test(endpoint ?? '') && dbNamePattern.test(database ?? '') &&
    !['postgres','neondb','template0','template1'].includes(database), 'invalid protected target configuration');
  const prefix = '/projects/'+project+'/branches/'+branch;
  async function get(path, why, permitMissing=false) {
    try {
      const response=await transport(root+path,{method:'GET',headers:{Authorization:`Bearer ${key}`,Accept:'application/json'},
        redirect:'error',signal:AbortSignal.timeout(12000)});
      if (permitMissing && response.status===404) return undefined;
      check(response.ok, why);
      return await response.json();
    } catch { throw new Error(why); }
  }
  const existing=await get(prefix,'could not read the dedicated branch with the existing key');
  check(existing?.branch?.id===branch && existing.branch.project_id===project && existing.branch.name==='preproduction',
    'wrong branch identity');
  const {endpoints}=await get(prefix+'/endpoints','could not read the branch compute');
  check(Array.isArray(endpoints)&&endpoints.filter(e=>e.id===endpoint&&e.branch_id===branch&&e.type==='read_write').length===1,
    'wrong compute identity');
  const {databases}=await get(prefix+'/databases','could not read databases');
  check(Array.isArray(databases)&&databases.filter(d=>d.name===database&&d.branch_id===branch).length===1,
    'wrong database identity');
  if (planOnly) {
    const roles=await get(prefix+'/roles','could not read roles on the dedicated branch');
    check(Array.isArray(roles?.roles) && roles.roles.length>0 && roles.roles.every(r=>r.branch_id===branch), 'wrong role inventory identity');
  }
  const auth=await get(prefix+'/auth','Better Auth is not active/readable on the dedicated branch',planOnly);
  if (planOnly && auth===undefined) return 'Existing key verified for preproduction project/branch, RW compute, DB and role inventory. Auth returned 404; no assumption about write permission or cause. No writes.';
  check(auth.auth_provider==='better_auth'&&auth.branch_id===branch&&auth.db_name===database&&typeof auth.base_url==='string','unexpected Auth integration');
  let issuer;
  try { issuer=new URL(auth.base_url); } catch { throw new Error('bad Auth issuer URL'); }
  const domain=issuer.hostname.slice(endpoint.length);
  check(issuer.protocol==='https:' && issuer.hostname.startsWith(endpoint) &&
    /^\.neonauth(?:\.c-[0-9]+)?\.[a-z0-9-]+\.[a-z0-9-]+\.neon\.tech$/.test(domain) &&
    [`/${database}/auth`,`/${database}/auth/`].includes(issuer.pathname) &&
    ![issuer.port,issuer.username,issuer.password,issuer.search,issuer.hash].some(Boolean),'Auth issuer mismatches dedicated compute or database');
  return 'Dedicated Neon preproduction compute, logical database and Managed Better Auth verified; no writes.';
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args=process.argv.slice(2);
  if (args.length>1 || (args.length && args[0]!=='--plan')) process.exit(2);
  verifyPreprod(process.env,fetch,{planOnly:args[0]==='--plan'}).then(console.log).catch(error=>{const text=String(error?.message);
    console.error('Neon preprod release gate refused: '+(/^(bad Auth|wrong |invalid protected|could not |Better Auth |unexpected Auth|Auth issuer)/.test(text)? text:'unexpected provider response'));
    process.exitCode=1;});
}
