import { describe, it, expect } from 'vitest';
import { randomBytes } from 'node:crypto';
import { HEALTH_FIELDS } from '@mej-allegria/shared';
import { seedFamilyHealth, demoHealth } from './family-health-seed';
import { buildFamilyDemo } from './family-demo-seed';
import { unseal } from '../../app/core/family-registration/registration-health.service';

describe('Fictional health seed', () => {
  it('covers every field, mixes signed and unsigned records, and carries no real data', () => {
    const all = [0, 1, 2, 3, 4].map(demoHealth);
    for (const h of all) expect(Object.keys(h.answers).sort()).toEqual([...HEALTH_FIELDS].sort());
    expect(all.some((h) => h.signature)).toBe(true);
    expect(all.some((h) => !h.signature)).toBe(true);
    expect(JSON.stringify(all)).not.toMatch(/@(?!example)/);
  });
  it('does nothing without a valid environment key (no secret in the seed)', async () => {
    const calls: unknown[] = [];
    const ds = { query: async (...a: unknown[]) => (calls.push(a), []) } as never;
    expect(await seedFamilyHealth(ds, [{ id: 1, firstName: 'A', lastName: 'B' }], {})).toBe(0);
    expect(calls).toHaveLength(0);
  });
  it('links non-draft youths to participants and stores sealed envelopes readable with the key', async () => {
    const key = randomBytes(32);
    const { family } = buildFamilyDemo();
    const inserted: { id: string; env: string }[] = [];
    const ds = {
      query: async (sql: string, p: unknown[] = []) => {
        if (sql.startsWith('SELECT')) return [{ id: family.id, dossier: family }];
        if (sql.startsWith('INSERT') && sql.includes('registration_health_submissions')) inserted.push({ id: p[1] as string, env: p[2] as string });
        return [];
      },
    } as never;
    const people = family.youths.map((_, i) => ({ id: 100 + i, firstName: 'Fictif' + i, lastName: 'Demo' }));
    const n = await seedFamilyHealth(ds, people, { FAMILY_HEALTH_ENCRYPTION_KEY: key.toString('base64') });
    expect(n).toBe(inserted.length);
    expect(n).toBeGreaterThan(0);
    const h = unseal(inserted[0].env, key, family.id + ':' + inserted[0].id);
    expect(Object.keys(h.answers)).toHaveLength(HEALTH_FIELDS.length);
    expect(family.youths.filter((y) => y.state !== 'DRAFT').every((y) => y.participantId)).toBe(true);
  });
});
