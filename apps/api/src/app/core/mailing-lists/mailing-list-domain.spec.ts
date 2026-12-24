import { describe, expect, it } from 'vitest';
import { buildManagedListAddress, mailingListDomain } from './mailing-list-domain';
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
