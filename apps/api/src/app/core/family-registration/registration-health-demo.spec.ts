import { describe, it, expect } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { RegistrationHealthService, seal } from './registration-health.service';
import { FamilyRegistrationService } from './family-registration.service';
import { familyPreviewHealthEnabled } from './family-preview';
import { EMPTY_HEALTH } from '@mej-allegria/shared';
const env = {
  FAMILY_PREVIEW_DEMO_ENABLED: 'pr42-fictional-only',
  RENDER_SERVICE_NAME: 'al-pr42-api-hz8q',
  RENDER_SERVICE_ID: 'srv-dc06l5mc6qcc73b9ar00',
  RENDER_EXTERNAL_HOSTNAME: 'al-pr42-api-hz8q.onrender.com',
  FAMILY_PREVIEW_IMAGE_ENABLED: 'pr42-prebuilt-only',
  FAMILY_PREVIEW_HEALTH_ENABLED: 'fictional-health-only',
  FAMILY_HEALTH_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
};
describe('isolated fictional health demo', () => {
  it('opens only the opted-in exact preview and never production or another service', async () => {
    for (const patch of [
      {},
      { RENDER_SERVICE_ID: 'wrong' },
      { FAMILY_PREVIEW_HEALTH_ENABLED: '' },
      { RENDER_GIT_BRANCH: 'main' },
      { FAMILY_HEALTH_ENCRYPTION_KEY: '' },
    ]) {
      const c = new ConfigService({ ...env, ...patch });
      const h = new RegistrationHealthService({} as never, c, {} as never);
      expect(!!(await h.enabled())).toBe(Object.keys(patch).length === 0);
    }
    expect(
      familyPreviewHealthEnabled(
        new ConfigService({ FAMILY_PREVIEW_HEALTH_ENABLED: 'fictional-health-only' }),
      ),
    ).toBe(false);
  });
  it('offers an explicitly fictional declaration, not an approval claim', async () => {
    const h = new RegistrationHealthService({} as never, new ConfigService(env), {} as never);
    expect(await h.declaration()).toMatchObject({ version: 'demo-fiction-1' });
    expect((await h.declaration()).text).toContain('fictives');
  });
  describe('open demo mode (Oracle demo and previews)', () => {
    const key = Buffer.alloc(32, 7).toString('base64');
    const oracle = { FAMILY_HEALTH_ORACLE_FAMILY_DEMO: 'fictional-only' };
    const svc = (cfg: Record<string, string>) =>
      new RegistrationHealthService({} as never, new ConfigService(cfg), {} as never);
    it('is open on Oracle with the env opt-in and a key, and reports the demo mode', async () => {
      const h = svc({
        ...oracle,
        FAMILY_HEALTH_DEMO_OPEN: 'fictional-only',
        FAMILY_HEALTH_ENCRYPTION_KEY: key,
      });
      expect(await h.enabled()).toBe(true);
      expect(await h.mode()).toBe('demo');
      expect((await h.declaration()).text).toContain('fictives');
    });
    it('stays closed without the opt-in (production) or without a valid key', async () => {
      expect(await svc({ FAMILY_HEALTH_ENCRYPTION_KEY: key }).enabled()).toBeFalsy();
      expect(await svc({ FAMILY_HEALTH_DEMO_OPEN: 'fictional-only' }).enabled()).toBeFalsy();
      expect(
        await svc({ FAMILY_HEALTH_DEMO_OPEN: 'oui', FAMILY_HEALTH_ENCRYPTION_KEY: key }).mode(),
      ).toBe('closed');
    });
    it('never replaces the approved production circuit', async () => {
      const h = svc({
        ...oracle,
        FAMILY_HEALTH_DEMO_OPEN: 'fictional-only',
        FAMILY_HEALTH_ENCRYPTION_KEY: key,
        FAMILY_HEALTH_APPROVAL_REFERENCE: 'ref',
        FAMILY_HEALTH_DECLARATION_VERSION: 'v1',
        FAMILY_HEALTH_DECLARATION_TEXT: 'texte réel',
      });
      expect(await h.mode()).toBe('approved');
      expect((await h.declaration()).text).toBe('texte réel');
    });
  });
  describe('family portal rules on isolated demo stacks', () => {
    const oracle = {
      FAMILY_HEALTH_ORACLE_FAMILY_DEMO: 'fictional-only',
      FAMILY_HEALTH_DEMO_OPEN: 'fictional-only',
      FAMILY_HEALTH_ENCRYPTION_KEY: env.FAMILY_HEALTH_ENCRYPTION_KEY,
    };
    const render = {
      RENDER_SERVICE_NAME: 'al-pr90-api',
      RENDER_EXTERNAL_HOSTNAME: 'al-pr90-api-4abc.onrender.com',
      FAMILY_HEALTH_DEMO_OPEN: 'fictional-only',
      FAMILY_HEALTH_ENCRYPTION_KEY: env.FAMILY_HEALTH_ENCRYPTION_KEY,
    };
    const approved = {
      FAMILY_HEALTH_APPROVAL_REFERENCE: 'ref',
      FAMILY_HEALTH_DECLARATION_VERSION: 'v1',
      FAMILY_HEALTH_DECLARATION_TEXT: 'texte réel',
    };
    it.each([
      ['Oracle open', oracle, false, 'DIGITAL_DEMO'],
      ['Oracle ignores a previously saved admin closure', oracle, true, 'DIGITAL_DEMO'],
      [
        'demo flag alone is insufficient',
        { ...oracle, FAMILY_HEALTH_ORACLE_FAMILY_DEMO: '' },
        false,
        'PAPER',
      ],
      ['no demo health opt-in', { ...oracle, FAMILY_HEALTH_DEMO_OPEN: '' }, false, 'PAPER'],
      ['invalid key', { ...oracle, FAMILY_HEALTH_ENCRYPTION_KEY: 'invalid' }, false, 'PAPER'],
      ['Render preview remains open', render, true, 'DIGITAL_DEMO'],
      [
        'Render preview needs matching PR hosts',
        { ...render, RENDER_EXTERNAL_HOSTNAME: 'al-pr91-api.onrender.com' },
        false,
        'PAPER',
      ],
      [
        'Render production is not a preview even with a demo flag',
        {
          ...render,
          RENDER_SERVICE_NAME: 'intranet-allegria-2027',
          RENDER_EXTERNAL_HOSTNAME: 'intranet-allegria-2027.onrender.com',
        },
        false,
        'PAPER',
      ],
      [
        'Render preview still needs the opt-in',
        { ...render, FAMILY_HEALTH_DEMO_OPEN: '' },
        false,
        'PAPER',
      ],
      ['production remains closed', {}, false, 'PAPER'],
      [
        'a qualified circuit keeps precedence',
        { ...oracle, ...approved },
        false,
        'DIGITAL_APPROVED',
      ],
      ['existing PR preview remains fictional', env, false, 'DIGITAL_DEMO'],
    ] as const)('%s', async (_label, config, closed, expected) => {
      const db = {
        query: async (sql: string, parameters?: string[]) => {
          if (sql.includes('registration_settings')) {
            return [{ rules: { previewDemoSeed: true, registrationOpen: true } }];
          }
          if (sql.includes('access_options')) {
            expect(parameters).toEqual(['HEALTH_DEMO_CLOSED']);
            return closed ? [{ enabled: true }] : [];
          }
          return [];
        },
      };
      const rules = await new FamilyRegistrationService(
        db as never,
        new ConfigService(config),
      ).rules();
      expect(rules.healthMode).toBe(expected);
      if (config !== env) {
        expect(rules.registrationOpen).toBe(false);
        expect(rules.previewDemo).toBe(false);
      }
    });
  });
  it('staff gets only submitted fictional samples, not drafts or other families', async () => {
    const sample = {
      ...structuredClone(EMPTY_HEALTH),
      signature: {
        name: 'Parent FICTIF',
        capacity: 'LEGAL',
        at: '2026-11-20T12:00:00Z',
        digest: 'FICTION',
      },
    };
    const family = {
      id: 'f',
      email: 'famille-demo@example.test',
      contact: {},
      youths: [
        { id: 'sent', state: 'SUBMITTED', identity: { firstName: 'Test', lastName: 'FICTIF' } },
        { id: 'draft', state: 'DRAFT', identity: { firstName: 'Draft', lastName: 'FICTIF' } },
      ],
    };
    const families = {
      list: async () => [family, { ...family, id: 'other', email: 'other@example.test' }],
      get: async () => family,
      rules: async () => ({ previewHealthSamples: { sent: sample, draft: sample } }),
    };
    const h = new RegistrationHealthService(
      { query: async () => [] } as never,
      new ConfigService(env),
      families as never,
    );
    expect(await h.staffList()).toMatchObject([{ familyId: 'f', youthId: 'sent', attested: true }]);
  });
});

it('refuses to attest a fictional health record without the distinct signature code', async () => {
  const key = Buffer.alloc(32, 1),
    youth = { id: 'y', identity: { firstName: 'FICTIF', dateOfBirth: '2012-05-01' } };
  const family = {
    email: 'famille-demo@example.test',
    contact: { name: 'Parent FICTIF' },
    youths: [youth],
  };
  const query = async (sql: string) =>
    sql.includes('SELECT dossier')
      ? [{ dossier: family }]
      : sql.includes('SELECT envelope')
        ? [
            {
              revision: 1,
              envelope: seal({ ...structuredClone(EMPTY_HEALTH), revision: 1 }, key, 'f:y'),
            },
          ]
        : [];
  const db = { query, transaction: async (fn: (m: unknown) => unknown) => fn({ query }) };
  const families = { get: async () => family, youth: () => youth, editable: () => undefined };
  const h = new RegistrationHealthService(db as never, new ConfigService(env), families as never);
  await expect(
    h.sign('f', 'y', 1, {
      version: 'demo-fiction-1',
      accepted: true,
      name: 'Parent FICTIF',
      capacity: 'LEGAL',
      appearance: { method: 'NAME' },
    }),
  ).rejects.toThrow('Code de signature');
  await expect(
    h.sign('f', 'y', 1, {
      version: 'wrong',
      accepted: true,
      name: 'Parent FICTIF',
      capacity: 'LEGAL',
    }),
  ).rejects.toThrow('Relisez');
});
