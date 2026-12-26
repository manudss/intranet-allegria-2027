import { betterAuth } from 'better-auth';
import { admin } from 'better-auth/plugins';

export const appOrigin = 'https://test-intranet.alegria2027.fr';
export const basePath = '/api/auth';
export const cookieName = '__Secure-neon-auth.session_token';
const runtimeRoutes = new Set(['POST /sign-in/email', 'GET /get-session', 'POST /sign-out']);
const seedRoute = 'POST /admin/create-user';

export function createAuth(database, secret) {
  if (typeof secret !== 'string' || !/^[0-9a-f]{80,128}$/.test(secret)) {
    throw new Error('An independently generated Better Auth fixture or deployment secret is required.');
  }
  return betterAuth({
    database, secret, basePath, baseURL: appOrigin, trustedOrigins: [appOrigin],
    advanced: { cookiePrefix: 'neon-auth', useSecureCookies: true },
    emailAndPassword: { enabled: true, disableSignUp: true, requireEmailVerification: true },
    emailVerification: { sendOnSignUp: false, sendOnSignIn: false },
    session: { cookieCache: { enabled: false } },
    plugins: [admin()],
    logger: { disabled: true },
  });
}

// For the existing server-side application proxy. This is not a public route.
// Keep all the provider's other handlers inaccessible, including reset and signup.
export function requestHandler(auth, { seed = false } = {}) {
  return async (request) => {
    const url = new URL(request.url);
    if (url.origin !== appOrigin || !url.pathname.startsWith(`${basePath}/`) ||
        request.headers.get('origin') !== appOrigin) return new Response(null, { status: 403 });
    const route = `${request.method} ${url.pathname.slice(basePath.length)}`;
    if (!runtimeRoutes.has(route) && !(seed && route === seedRoute)) {
      return new Response(null, { status: 404 });
    }
    if (route === 'GET /get-session' && url.search !== '?disableCookieCache=true') {
      return new Response(null, { status: 400 });
    }
    if (route !== 'GET /get-session' && url.search) return new Response(null, { status: 400 });
    return auth.handler(request);
  };
}
