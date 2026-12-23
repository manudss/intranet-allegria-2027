export async function demoLogin(base, email, password = 'demo-only-not-a-secret') {
  const origin = new URL(base).origin;
  if (!['localhost', '127.0.0.1'].includes(new URL(base).hostname) &&
      !/^https:\/\/al-(?:pr[1-9][0-9]*|na-[1-9][0-9]*)-api(?:-[a-z0-9]+)?\.onrender\.com$/.test(origin)) {
    throw new Error('Only a local fixture or an isolated Render preview can receive demo credentials.');
  }
  const result = await fetch(`${origin}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ email, password }),
  });
  const cookie = result.headers.getSetCookie().find((value) => value.startsWith('__Secure-neon-auth.session_token='))?.split(';')[0];
  if (!result.ok || !cookie) throw new Error(`Demo login failed: HTTP ${result.status}`);
  return { cookie, user: (await result.json()).user };
}
