import { describe, expect, it } from 'vitest';
import {
  ALEGRIA_PRODUCTION_LIST_DOMAIN,
  ALEGRIA_STAGE_LIST_DOMAIN,
  buildManagedListAddress,
  mailingListDomain,
} from './mailing-list-domain';
import { MailmanCore } from './mailman-core';
import { projectVolunteerLists } from './volunteer-list-projection';
import { volunteerMailingLabSeed } from './volunteer-mailing-lab-seed';

describe('Domaine des listes et exemples de recette', () => {
  it('exige le domaine réel explicite et sépare totalement le domaine fictif', () => {
    expect(buildManagedListAddress('alegria-exemple', 'production', 'liste.alegria2027.fr')).toBe(
      'alegria-exemple@liste.alegria2027.fr',
    );
    for (const value of [
      undefined,
      'https://liste.alegria2027.fr',
      'another-dedicated.alegria2027.fr',
      'lists.alegria.example',
      'test.alegria2027.fr',
      'mailpit.alegria2027.fr',
      'liste-.alegria2027.fr',
      '127.0.0.1',
    ]) {
      expect(() => mailingListDomain('production', value)).toThrow();
    }
    expect(() => volunteerMailingLabSeed('liste.alegria2027.fr')).toThrow();
  });

  it('bloque le domaine prod dans les tests et cloisonne dev, préprod et chaque instance', async () => {
    const prod = 'liste.alegria2027.fr';
    const test = ALEGRIA_STAGE_LIST_DOMAIN;
    expect(() => mailingListDomain('development', prod)).toThrow();
    expect(() => mailingListDomain('preproduction', prod)).toThrow();
    expect(() => mailingListDomain('production', test)).toThrow();
    expect(() => buildManagedListAddress('alegria-exemple', 'development', test)).toThrow();
    expect(buildManagedListAddress('alegria-exemple', 'development', test, 'dev01')).toBe(
      `alegria-dev-dev01-exemple@${test}`,
    );
    expect(buildManagedListAddress('alegria-exemple', 'preproduction', test, 'dev01')).toBe(
      `alegria-preprod-dev01-exemple@${test}`,
    );
    expect(buildManagedListAddress('alegria-exemple', 'development', test, 'dev02')).toBe(
      `alegria-dev-dev02-exemple@${test}`,
    );
    const doNotFetch: typeof fetch = () => {
      throw new Error('Unexpected network call');
    };
    const stage = {
      mode: 'development' as const,
      stageInstance: 'dev01',
      endpoint: 'https://stage.example/3.1/',
      username: 'fixture',
      password: 'fixture',
    };
    expect(() => new MailmanCore({ ...stage, listDomain: prod }, doNotFetch)).toThrow(
      'does not match',
    );
    const core = new MailmanCore({ ...stage, listDomain: test }, doNotFetch);
    const first = projectVolunteerLists(volunteerMailingLabSeed().snapshot)[0];
    if (!first.ready) throw new Error('Fixture must project');
    await expect(
      core.preview({ ...first.spec, address: `alegria-preprod-dev01-exemple@${test}` }),
    ).rejects.toThrow('configured Mailman stage');
    await expect(
      core.preview({ ...first.spec, address: `alegria-dev-dev02-exemple@${test}` }),
    ).rejects.toThrow('configured Mailman stage');
    await expect(
      core.reconcileIsolated({ ...first.spec, address: `alegria-dev-dev01-exemple@${test}` }),
    ).rejects.toThrow('loopback lab');
  });

  it('refuse en prod un domaine de recette et toute écriture distante même avec le bon domaine', async () => {
    const doNotFetch: typeof fetch = () => {
      throw new Error('Unexpected network call');
    };
    const configuration = {
      mode: 'production' as const,
      endpoint: 'https://private-core.example/3.1/',
      username: 'fixture',
      password: 'fixture',
    };
    expect(
      () =>
        new MailmanCore({ ...configuration, listDomain: ALEGRIA_STAGE_LIST_DOMAIN }, doNotFetch),
    ).toThrow('does not match');
    const core = new MailmanCore(
      { ...configuration, listDomain: ALEGRIA_PRODUCTION_LIST_DOMAIN },
      doNotFetch,
    );
    const first = projectVolunteerLists(volunteerMailingLabSeed().snapshot)[0];
    if (!first.ready) throw new Error('Fixture must project');
    await expect(
      core.preview({
        ...first.spec,
        address: `alegria-dev-dev01-exemple@${ALEGRIA_STAGE_LIST_DOMAIN}`,
      }),
    ).rejects.toThrow('configured Mailman domain');
    await expect(
      core.reconcileIsolated({
        ...first.spec,
        address: `alegria-exemple@${ALEGRIA_PRODUCTION_LIST_DOMAIN}`,
      }),
    ).rejects.toThrow('loopback lab');
  });

  it('accepte le noyau interne en clair, et seulement lui', () => {
    const doNotFetch: typeof fetch = () => {
      throw new Error('Unexpected network call');
    };
    const configuration = {
      mode: 'production' as const,
      username: 'fixture',
      password: 'fixture',
      listDomain: ALEGRIA_PRODUCTION_LIST_DOMAIN,
    };
    // Le service Compose interne, et lui seul : meme port, meme nom.
    expect(
      () => new MailmanCore({ ...configuration, endpoint: 'http://core:8001/3.1/' }, doNotFetch),
    ).not.toThrow();
    for (const endpoint of [
      'http://core/3.1/',
      'http://core:8000/3.1/',
      'http://core.local:8001/3.1/',
      'http://10.0.0.5:8001/3.1/',
      'http://127.0.0.1:8001/3.1/',
      'http://liste.alegria2027.fr:8001/3.1/',
    ]) {
      expect(() => new MailmanCore({ ...configuration, endpoint }, doNotFetch)).toThrow(
        'Invalid Mailman Core configuration',
      );
    }
    // La boucle locale en clair reste reservee au mode lab.
    expect(
      () =>
        new MailmanCore(
          {
            ...configuration,
            mode: 'lab',
            endpoint: 'http://127.0.0.1:8001/3.1/',
            listDomain: 'liste.alegria.example',
          },
          doNotFetch,
        ),
    ).not.toThrow();
  });

  it('compare cinq listes sur des comptes fictifs et isole le mode récap par alias', () => {
    const { accounts, snapshot } = volunteerMailingLabSeed();
    expect(accounts.every((account) => account.email.endsWith('.example'))).toBe(true);
    const lists = projectVolunteerLists(snapshot);
    expect(lists.every((list) => list.ready && list.spec.address.endsWith('.example'))).toBe(true);
    expect(lists.map((list) => list.ready && list.spec.recipients.length)).toEqual([3, 2, 3, 5, 5]);
    const digest = lists.flatMap((list) =>
      list.ready ? list.spec.recipients.filter((x) => x.delivery === 'plaintext_digests') : [],
    );
    expect(digest.map((x) => x.email)).toEqual(['digest@volunteer.example']);
  });
});
