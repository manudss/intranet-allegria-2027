export function captureFixture(now = Date.now()) {
  const iso = value => new Date(value).toISOString();
  const expiresAt = iso(now + 60 * 60_000);
  const scope = {
    projectId: 'noisy-wind-48690750', parentId: 'br-winter-river-b2h8ysln', branchId: 'br-fictional-fixture',
    branchName: 'preview/neon-auth-proof-14200002', defaultBranch: false, protectedBranch: false, expiresAt,
    endpointId: 'ep-fictional-fixture', sourceSha: 'c'.repeat(40),
    image: `ghcr.io/manudss/intranet-allegria-2027@sha256:${'a'.repeat(64)}`, renderWorkspaceId: 'tea-dbppb5d9fdbs73f1fqf0',
    renderServiceId: 'srv-example', origin: 'https://al-na-14200002-api.onrender.com', runtime: 'image', plan: 'free',
  };
  const review = {
    branchId: scope.branchId, branchName: scope.branchName, expiresAt, trustedOrigins: [scope.origin], allowLocalhost: false,
    issuer: 'https://ep-fictional-fixture.neonauth.c-6.eu-central-1.aws.neon.tech/allegria_auth_preview/auth',
    sender: 'auth-preview@test.alegria2027.fr', smtpHost: 'mailpit.alegria2027.fr', smtpPort: 465,
    customSmtp: true, webhooksEnabled: false, passwordSignIn: true, passwordSignUp: false, resetRevokesSessions: true,
    magicEnabled: true, magicNewRegistration: false, magicMinutes: 5, observedAt: iso(now - 1000),
  };
  return { scope, review };
}
