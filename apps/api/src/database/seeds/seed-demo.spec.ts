import { demoEmail, demoEmailDomain } from './demo-email';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { demoSeedPassword } from './neon-demo-identities';

// Le seed alimente des environnements de demo : ses comptes doivent etre
// connectables sans consulter le code, et les comptes benevoles doivent
// pouvoir ouvrir "Mon espace" (role VOLUNTEERS, sinon 403 sur /api/me/*).
describe('seed demo accounts', () => {
  const seed = readFileSync(join(__dirname, 'seed.ts'), 'utf8');

  it('defines a single documented demo password', () => {
    expect(seed).toContain("const DEMO_PASSWORD = 'demo-only-not-a-secret';");
  });

  it('uses the shared demo password for every seeded account', () => {
    expect(seed).toContain('linkDemoIdentities(dataSource, demoPassword)');
    expect(seed).not.toMatch(/console\.log\([^\n]*(DEMO_PASSWORD|demoPassword)/);
    expect(seed).not.toContain('hashPassword(');
  });

  it('refuses the fixture password and missing secrets on hosted previews', () => {
    const fixture = 'fictitious-local-credential';
    const hosted = { NEON_AUTH_APP_ORIGIN: 'https://example.test' };
    expect(() => demoSeedPassword(fixture, hosted)).toThrow(/private password/);
    expect(() => demoSeedPassword(fixture, { ...hosted, NEON_AUTH_HOSTED_DEMO_SEED_PASSWORD: fixture })).toThrow(/private password/);
    const isolated = 'noLiveSecretInThisUnitTest2026';
    expect(demoSeedPassword(fixture, { ...hosted, NEON_AUTH_HOSTED_DEMO_SEED_PASSWORD: isolated })).toBe(isolated);
    expect(demoSeedPassword(fixture, { NEON_AUTH_APP_ORIGIN: 'http://localhost:3000' })).toBe(fixture);
  });

  it('assigns the VOLUNTEERS role to volunteer accounts', () => {
    const animatorLoop =
      /for \(const animatorUser of animatorUsers\) \{([\s\S]*?)\n {4}\}/.exec(seed)?.[1] ?? '';
    expect(animatorLoop).toContain('ROLE_CODES.volunteers');
  });

  it('keeps group and pole dates on the event window (31 oct. - 3 nov. 2027)', () => {
    // Dates groupe/pole situees hors evenement avant la correction.
    // (refDate faker et maj des fiches sante restent volontairement anterieures
    // a l'evenement : dossiers remplis en amont.)
    expect(seed).not.toMatch(/2027-07-(15|19|27|30)/);
  });

  it('lists usable demo accounts in the seed logs', () => {
    expect(seed).toContain('Comptes de demo utilisables');
    expect(seed).toContain('animator.1@${demoEmailDomain()}');
  });

  it('seeds a delegation manager demo account scoped to one delegation', () => {
    expect(seed).toContain("DELEGATION_MANAGER_EMAIL = demoEmail('responsable.delegation')");
    expect(seed).toContain('scopeRows.push({ userId: delegationManagerUser.id');
  });

  it('seeds several more delegation managers, each scoped to their own delegation', () => {
    expect(seed).toContain('EXTRA_DELEGATION_MANAGERS');
    expect(seed).toContain("demoEmail('responsable.delegation.annecy')");
    expect(seed).toContain('scopeRows.push({ userId: extraManagerUsers[i].id');
  });
});


describe('fictional account addresses by target', () => {
  it('switches only a newly provisioned disposable HTTPS preview to the exact test subdomain', () => {
    const env = { NEON_AUTH_SEED_TARGET: 'disposable-preview', NEON_AUTH_DEMO_EMAIL_DOMAIN: 'test.alegria2027.fr',
      NEON_AUTH_APP_ORIGIN: 'https://al-pr93-api.onrender.com' };
    expect(demoEmail('sante', env)).toBe('sante@test.alegria2027.fr');
    expect(demoEmailDomain({ ...env, NEON_AUTH_APP_ORIGIN: 'https://alegria2027.fr' })).toBe('allegria.local');
    expect(demoEmailDomain({ ...env, NEON_AUTH_SEED_TARGET: 'ci-fixture' })).toBe('allegria.local');
    expect(demoEmailDomain({ ...env, NEON_AUTH_DEMO_EMAIL_DOMAIN: 'wrong.example.com' })).toBe('allegria.local');
  });
});
