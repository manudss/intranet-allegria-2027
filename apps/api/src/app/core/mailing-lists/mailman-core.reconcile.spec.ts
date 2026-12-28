import { describe, expect, it } from 'vitest';
import { ALEGRIA_PRODUCTION_LIST_DOMAIN } from './mailing-list-domain';
import { MailmanCore } from './mailman-core';
import type { MailingListSpec } from './mailing-list-plan';

type Member = {
  id: string;
  email: string;
  role: string;
  delivery_mode?: string;
  moderation_action?: string;
};

/** Petit noyau Mailman en memoire : listes, roster, membres. Aucun reseau. */
function fakeMailman() {
  const lists = new Map<string, Member[]>();
  const domains = new Set<string>();
  const domainCalls = { get: 0, post: 0 };
  let counter = 0;
  const nextId = () => (++counter).toString(16).padStart(32, '0');
  const handler = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const path = url.pathname.replace('/3.1/', '');
    const method = (init?.method ?? 'GET').toUpperCase();
    // Le client envoie des formulaires URL-encodees, pas du JSON.
    const body = init?.body
      ? (Object.fromEntries(new URLSearchParams(String(init.body))) as Record<string, string>)
      : ({} as Record<string, string>);
    const domainPath = path.match(/^domains\/(.+)$/);
    if (method === 'GET' && domainPath) {
      domainCalls.get += 1;
      return domains.has(decodeURIComponent(domainPath[1]))
        ? new Response('{}', { status: 200 })
        : new Response(null, { status: 404 });
    }
    if (method === 'POST' && path === 'domains') {
      domainCalls.post += 1;
      domains.add(String(body.mail_host));
      return new Response(null, { status: 201 });
    }
    const listPath = path.match(/^lists\/([^/]+)$/);
    if (method === 'GET' && listPath) {
      const id = decodeURIComponent(listPath[1]);
      return lists.has(id) ? new Response('{}', { status: 200 }) : new Response(null, { status: 404 });
    }
    if (method === 'POST' && path === 'lists') {
      // Le noyau cree sur l'adresse, puis identifie la liste par son identifiant pointe.
      lists.set(String(body.fqdn_listname).replace('@', '.'), []);
      return new Response(null, { status: 201 });
    }
    if (method === 'PATCH' && /^lists\/[^/]+\/config$/.test(path)) {
      return new Response(null, { status: 204 });
    }
    if (method === 'POST' && path === 'members') {
      const members = lists.get(body.list_id);
      if (!members) return new Response(null, { status: 404 });
      const id = nextId();
      members.push({
        id,
        email: body.subscriber,
        role: body.role,
        ...(body.delivery_mode ? { delivery_mode: body.delivery_mode } : {}),
      });
      return new Response(null, { status: 201, headers: { location: `/3.1/members/${id}` } });
    }
    const memberPath = path.match(/^members\/([0-9a-f]{32})$/);
    if (method === 'PATCH' && memberPath) {
      for (const members of lists.values()) {
        const found = members.find((member) => member.id === memberPath[1]);
        if (found) Object.assign(found, body);
      }
      return new Response(null, { status: 204 });
    }
    if (method === 'DELETE' && memberPath) {
      for (const [id, members] of lists) {
        lists.set(id, members.filter((member) => member.id !== memberPath[1]));
      }
      return new Response(null, { status: 204 });
    }
    const rosterPath = path.match(/^lists\/([^/]+)\/roster\/([a-z]+)$/);
    if (method === 'GET' && rosterPath) {
      const id = decodeURIComponent(rosterPath[1]);
      const role = rosterPath[2];
      const entries = (lists.get(id) ?? [])
        .filter((member) => member.role === role)
        .map((member) => ({
          list_id: id,
          role,
          member_id: member.id,
          email: member.email,
          ...(member.delivery_mode ? { delivery_mode: member.delivery_mode } : {}),
          ...(member.moderation_action ? { moderation_action: member.moderation_action } : {}),
        }));
      return new Response(JSON.stringify({ start: 0, total_size: entries.length, entries }), {
        status: 200,
      });
    }
    return new Response(null, { status: 500 });
  };
  return { handler, lists, domains, domainCalls };
}

const spec: MailingListSpec = {
  address: `alegria-commission-accueil@${ALEGRIA_PRODUCTION_LIST_DOMAIN}`,
  displayName: 'Commission accueil',
  policy: 'team-discussion',
  weeklyDigestEnabled: false,
  recipients: [
    { email: 'benevole1@example.org', delivery: 'regular' },
    { email: 'benevole2@example.org', delivery: 'plaintext_digests' },
  ],
  managers: ['responsable@example.org'],
};

const configuration = {
  mode: 'production' as const,
  // Transport en clair du reseau interne : couvert par son propre test, pas ici.
  endpoint: 'https://core.alegria2027.fr/3.1/',
  username: 'restadmin',
  password: 'secret-de-recette',
  listDomain: ALEGRIA_PRODUCTION_LIST_DOMAIN,
};

describe('Ecriture reelle du noyau Mailman', () => {
  it('cree la liste, ajoute le roster et converge sans doublon', async () => {
    const fake = fakeMailman();
    const core = new MailmanCore(configuration, fake.handler);
    const manager = { email: 'responsable@example.org', delivery: 'regular' as const };
    const complete: MailingListSpec = { ...spec, recipients: [...spec.recipients, manager] };

    await core.reconcile(complete);
    const members = fake.lists.get(spec.address.replace('@', '.')) ?? [];
    expect(members.filter((member) => member.role === 'member')).toHaveLength(3);
    expect(members.filter((member) => member.role === 'owner')).toHaveLength(1);
    expect(members.filter((member) => member.role === 'moderator')).toHaveLength(1);

    // Rejouer ne cree ni ne duplique rien.
    await core.reconcile(complete);
    expect(fake.lists.get(spec.address.replace('@', '.')) ?? []).toHaveLength(members.length);
  });

  it('declare le domaine du noyau quand il manque, une seule fois par instance', async () => {
    const fake = fakeMailman();
    const core = new MailmanCore(configuration, fake.handler);
    const manager = { email: 'responsable@example.org', delivery: 'regular' as const };
    const complete: MailingListSpec = { ...spec, recipients: [...spec.recipients, manager] };

    // Un noyau neuf ne connait aucun domaine : sans declaration, la creation de liste echoue.
    await core.reconcile(complete);
    expect(fake.domains.has(ALEGRIA_PRODUCTION_LIST_DOMAIN)).toBe(true);
    expect(fake.domainCalls).toEqual({ get: 1, post: 1 });

    // Le domaine est connu : plus aucune lecture ni ecriture de domaine sur les listes suivantes.
    await core.reconcile(complete);
    expect(fake.domainCalls).toEqual({ get: 1, post: 1 });
  });

  it('refuse un roster qui ne converge pas apres ecriture', async () => {
    const fake = fakeMailman();
    const deaf = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      // Les ajouts de membres sont acceptes mais jamais enregistres : le controle final doit
      // refuser plutot que de laisser une liste a moitie remplie.
      if ((init?.method ?? 'GET').toUpperCase() === 'POST' && String(input).endsWith('/members')) {
        return new Response(null, {
          status: 201,
          headers: { location: '/3.1/members/0123456789abcdef0123456789abcdef' },
        });
      }
      return fake.handler(input, init);
    };
    const core = new MailmanCore(configuration, deaf);
    const manager = { email: 'responsable@example.org', delivery: 'regular' as const };
    await expect(
      core.reconcile({ ...spec, recipients: [...spec.recipients, manager] }),
    ).rejects.toThrow('roster differs after reconciliation');
  });
});
