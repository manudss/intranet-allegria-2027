import { durableEndpointPair, DURABLE_MODE } from '../../app/core/auth/ovh-durable-auth';
export const LOCAL_FIXTURE_DOMAIN = 'allegria.local';
export const HOSTED_FIXTURE_DOMAIN = 'test.alegria2027.fr';
const disposableOrigin = /^https:\/\/al-(?:na-[1-9][0-9]{0,23}|pr[1-9][0-9]{0,5}(?:-neon)?)-api(?:-[a-z0-9]+)?\.onrender\.com$/;

export function demoEmailDomain(env: NodeJS.ProcessEnv = process.env) {
  if (env.NEON_AUTH_SEED_TARGET === DURABLE_MODE && env.OVH_AUTH_MANAGED_DEMO_SEED === 'seeded-preprod-v1') {
    const target = durableEndpointPair(env, true);
    if (!target) throw new Error('Dedicated OVH demo email scope is missing.');
    return target.captureDomain;
  }
  return env.NEON_AUTH_SEED_TARGET === 'disposable-preview' &&
    env.NEON_AUTH_DEMO_EMAIL_DOMAIN === HOSTED_FIXTURE_DOMAIN &&
    disposableOrigin.test(env.NEON_AUTH_APP_ORIGIN ?? '') ? HOSTED_FIXTURE_DOMAIN : LOCAL_FIXTURE_DOMAIN;
}

export function demoEmail(localPart: string, env: NodeJS.ProcessEnv = process.env) {
  return `${localPart}@${demoEmailDomain(env)}`;
}
