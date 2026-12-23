export const LOCAL_FIXTURE_DOMAIN = 'allegria.local';
export const HOSTED_FIXTURE_DOMAIN = 'test.alegria2027.fr';
const disposableOrigin = /^https:\/\/al-(?:na-[1-9][0-9]{0,23}|pr[1-9][0-9]{0,5}(?:-neon)?)-api(?:-[a-z0-9]+)?\.onrender\.com$/;

export function demoEmailDomain(env: NodeJS.ProcessEnv = process.env) {
  return env.NEON_AUTH_SEED_TARGET === 'disposable-preview' &&
    env.NEON_AUTH_DEMO_EMAIL_DOMAIN === HOSTED_FIXTURE_DOMAIN &&
    disposableOrigin.test(env.NEON_AUTH_APP_ORIGIN ?? '') ? HOSTED_FIXTURE_DOMAIN : LOCAL_FIXTURE_DOMAIN;
}

export function demoEmail(localPart: string, env: NodeJS.ProcessEnv = process.env) {
  return `${localPart}@${demoEmailDomain(env)}`;
}
