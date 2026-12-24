/** Synthetic credential for isolated HTTP contract tests. */
export const fixtureSession = (role: string) => ({
  cookie: `__Secure-neon-auth.session_token=${role}`,
  origin: 'https://fixture.example.test',
});
