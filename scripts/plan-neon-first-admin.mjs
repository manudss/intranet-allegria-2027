// Read-only. An attested empty issuer and a one-time authorization are required.
// No account creation by email matching and no access to the previous environment.
const project = 'noisy-wind-48690750';
const template = 'br-winter-river-b2h8ysln';
const branchId = /^br-[a-z0-9-]{1,59}$/;
const attempt = /^[1-9][0-9]{0,23}$/;
const synthetic = /^[a-z0-9][a-z0-9._+-]{0,95}@test\.alegria2027\.fr$/;
const subject = /^[A-Za-z0-9_-]{1,128}$/;

export function planFirstAdmin({ run, origin, approvedMailbox, target, provider, receipt, approval, now = Date.now() } = {}) {
  if (approval !== 'fictional-clean-admin-only' || !attempt.test(run ?? '') ||
      !synthetic.test(approvedMailbox ?? '') || !new RegExp(`^https://al-na-${run}-api(?:-[a-z0-9]+)?\\.onrender\\.com$`).test(origin ?? '')) {
    throw new Error('A separate fictional test and verified mailbox are required.');
  }
  const node = target?.endpoint;
  const expiry = Date.parse(target?.expires_at ?? '');
  const issuer = provider?.base_url?.replace(/\/$/, '');
  if (target?.project_id !== project || target.parent_id !== template || !branchId.test(target.id ?? '') ||
      target.name !== `preview/neon-admin-bootstrap-${run}` || target.default !== false || target.protected !== false ||
      !Number.isFinite(expiry) || expiry <= now || expiry > now + 240 * 60_000 ||
      !/^ep-[a-z0-9-]+$/.test(node ?? '') || provider?.branch_id !== target.id || provider.auth_provider !== 'better_auth' ||
      provider.db_name !== 'allegria_auth_preview' || !new RegExp(`^https://${node}\\.neonauth(?:\\.c-[0-9]+)?\\.[a-z0-9-]+\\.[a-z0-9-]+\\.neon\\.tech/allegria_auth_preview/auth$`).test(issuer ?? '') ||
      provider.origins?.length !== 1 || provider.origins[0] !== origin || provider.allowLocalhost !== false ||
      provider.magicLink?.enabled !== true || provider.magicLink?.disable_sign_up !== true || provider.magicLink.expires_in !== 5 ||
      provider.passwordSignUpDisabled !== true || provider.captureSink !== 'private-mailpit' || provider.webhooksDisabled !== true ||
      !Array.isArray(provider.users) || provider.users.length > 1) {
    throw new Error('The exact fresh, private-capture provider was not verified.');
  }
  const base = { project, branch: target.id, database: provider.db_name, issuer, origin, run };
  if (!receipt) {
    if (provider.users.length) throw new Error('Provider already has a user. Refusing adoption; recover a verified creation receipt.');
    return { operation: 'create-provider-user-once', ...base, userPayload: { email: approvedMailbox } };
  }
  const user = provider.users[0];
  if (receipt.plan !== 'first-admin-created' || receipt.branch !== target.id || receipt.issuer !== issuer ||
      !subject.test(receipt.id ?? '') || !user || user.id !== receipt.id || user.email !== approvedMailbox || user.role !== 'user') {
    throw new Error('Provider user does not match the original creation receipt.');
  }
  return { operation: 'link-local-admin', ...base, mailbox: approvedMailbox, subject: receipt.id };
}
