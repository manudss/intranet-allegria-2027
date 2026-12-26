import * as oidc from 'openid-client';
import { httpsUrl } from '../policy.mjs';

/** Adapted from the isolated suite proof: no Render host/issuer/client or workflow assumptions. */
export async function makeMailpitClient({ issuer, clientId, secret, callback }) {
  const base = httpsUrl(issuer);
  const target = httpsUrl(callback);
  if (base.href !== issuer || target.href !== callback || target.pathname !== '/oauth2/callback' ||
      !/^[A-Za-z0-9_.~-]{6,180}$/.test(clientId ?? '') || typeof secret !== 'string' || !secret) throw new Error('Invalid Mailpit OIDC configuration');
  const discovery = new URL(`${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`);
  const client = await oidc.discovery(discovery, clientId, { client_secret: secret }, oidc.ClientSecretBasic(secret), { timeout: 8 });
  const metadata = client.serverMetadata();
  if (metadata.issuer !== issuer || !metadata.code_challenge_methods_supported?.includes('S256') ||
      !metadata.token_endpoint_auth_methods_supported?.includes('client_secret_basic')) throw new Error('Unexpected issuer capabilities');
  for (const key of ['authorization_endpoint', 'token_endpoint', 'jwks_uri', 'userinfo_endpoint']) {
    if (httpsUrl(metadata[key]).origin !== base.origin) throw new Error('Unexpected issuer endpoint');
  }
  oidc.enableNonRepudiationChecks(client);
  client.timeout = 8;
  return {
    async start() {
      const verifier = oidc.randomPKCECodeVerifier();
      const tx = { verifier, nonce: oidc.randomNonce(), state: oidc.randomState(), deadline: Date.now() + 180000 };
      return { tx, url: oidc.buildAuthorizationUrl(client, { redirect_uri: callback, scope: 'openid email profile',
        state: tx.state, nonce: tx.nonce, code_challenge_method: 'S256', code_challenge: await oidc.calculatePKCECodeChallenge(verifier) }) };
    },
    async finish(url, tx) {
      if (!tx || tx.done || tx.deadline <= Date.now() || url.origin !== target.origin || url.pathname !== target.pathname) throw new Error('Expired or mismatched login');
      tx.done = true;
      const tokens = await oidc.authorizationCodeGrant(client, url, { expectedNonce: tx.nonce, expectedState: tx.state, pkceCodeVerifier: tx.verifier });
      const claims = tokens.claims();
      if (claims?.iss !== issuer || typeof claims.sub !== 'string' || !claims.sub) throw new Error('Invalid identity');
      await oidc.fetchUserInfo(client, tokens.access_token, claims.sub);
      return { issuer, sub: claims.sub };
    },
  };
}
