// Read-only and restricted to the project reserved for this receipt.
const project = 'snowy-voice-57938263';
const branch = 'br-shy-tooth-bhi2mm60';
const endpoint = 'ep-falling-boat-bhax47ko';
const database = 'allegria_auth_preprod';
const origin = 'https://test-intranet.alegria2027.fr';
const suffix = '.c-10.eu-central-1.aws.neon.tech';
const key = process.env.NEON_MANAGED_PREPROD_API_KEY;
const root = 'https://console.neon.tech/api/v2/projects/';
function assert(c, m) { if (!c) throw new Error(m); }
async function get(path) {
  const res = await fetch(root + path, {redirect:'error', signal:AbortSignal.timeout(10000), headers:{authorization:`Bearer ${key}`}});
  assert(res.ok, 'Unexpected response while reading dedicated scope');
  return res.json();
}
async function verify() {
  assert(key, 'Missing scoped environment key');
  const deny = await fetch(root+'noisy-wind-48690750',{redirect:'error',signal:AbortSignal.timeout(10000),headers:{authorization:`Bearer ${key}`}});
  assert([403,404].includes(deny.status),'Scoped key could read an unrelated project');
  const base = project+'/branches/'+branch;
  const [p, b, e, d, a, pw, oauth, local, domains, mail] = await Promise.all([
    project,base,base+'/endpoints',base+'/databases',base+'/auth',base+'/auth/email_and_password',
    base+'/auth/oauth_providers',base+'/auth/allow_localhost',base+'/auth/domains',base+'/auth/webhooks',
  ].map(get));
  assert(p.project.id===project && p.project.name==='alegria-ovh-preproduction-auth' &&
    b.branch.id===branch && b.branch.project_id===project && b.branch.parent_id==null, 'Dedicated branch pin mismatch');
  assert(e.endpoints.length===1 && e.endpoints[0].id===endpoint && e.endpoints[0].host===endpoint+suffix &&
    d.databases.length===1 && d.databases[0].name===database, 'Unexpected endpoint or database inventory');
  assert(a.auth_provider==='better_auth' && a.branch_id===branch && a.db_name===database &&
    a.base_url===`https://${endpoint}.neonauth${suffix}/${database}/auth`, 'Managed issuer mismatch');
  assert(pw.enabled===true && pw.disable_sign_up===false && oauth.providers.length===0 && local.allow_localhost===false &&
    domains.domains.length===1 && domains.domains[0].domain===origin,'Expected HTTPS and email signup policy not confirmed');
  console.log('Dedicated project, scope, database, managed issuer, single canonical origin and enabled signup confirmed.');
  console.log(`Provider verification required: ${pw.require_email_verification===true}; capture webhook enabled: ${mail.enabled===true}. This is not a release or capture proof.`);
}
verify().catch(e=>{ console.error('Read-only environment check failed: '+(e instanceof Error && /^[A-Za-z ]+$/.test(e.message)?e.message:'check incomplete'));process.exitCode=1; });
