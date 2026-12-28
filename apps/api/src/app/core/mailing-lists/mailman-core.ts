import { Buffer } from 'node:buffer';
import {
  type MailingListMode,
  mailingListDomain,
  mailingListStagePrefix,
} from './mailing-list-domain';
import {
  type MailingListSpec,
  type MailmanMembership,
  managedListAddress,
  mailmanSettings,
  planRoster,
} from './mailing-list-plan';

export interface MailmanCoreOptions {
  mode: MailingListMode;
  stageInstance?: string;
  /**
   * HTTPS, boucle locale en mode lab, ou reseau Compose interne en clair (hote `core`,
   * port 8001), versionne a /3.1/. Jamais fourni par une requete.
   */
  endpoint: string;
  username: string;
  password: string;
  listDomain: string;
}

/**
 * Seuls ces noms d'hote, sur ce port, peuvent joindre le noyau en clair. `core` est le nom
 * du service dans le reseau Compose `mailman`, declare `internal: true` et sans route
 * sortante : le noyau n'ecoute en plus qu'en boucle locale sur l'hote. La table est fermee
 * et aucune variable d'environnement ne peut l'elargir.
 */
const INTERNAL_HTTP_HOSTS = new Map([['core', '8001']]);

const ROLES = ['member', 'owner', 'moderator'] as const;
const VALID_ID = /^[a-f0-9]{32}$/i;
const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Mailman Core server-side adapter. No controller or background job enables it. */
export class MailmanCore {
  private readonly root: URL;
  private readonly auth: string;
  private readonly domain: string;
  private readonly mode: MailingListMode;
  private readonly stagePrefix: string | null;
  /** Le domaine n'est declare qu'une fois par instance : un passage de synchronisation, pas une liste. */
  private domainReady = false;

  constructor(
    options: MailmanCoreOptions,
    private readonly request: typeof fetch = fetch,
  ) {
    const root = new URL(options.endpoint);
    const loopback = ['127.0.0.1', '[::1]'].includes(root.hostname);
    const internalHttp =
      root.protocol === 'http:' && INTERNAL_HTTP_HOSTS.get(root.hostname) === root.port;
    const labLoopback = root.protocol === 'http:' && loopback && options.mode === 'lab';
    if (
      (root.protocol !== 'https:' && !internalHttp && !labLoopback) ||
      root.pathname !== '/3.1/' ||
      root.username ||
      root.password ||
      root.search ||
      root.hash ||
      !options.username ||
      options.username.includes(':') ||
      !options.password
    ) {
      throw new Error('Invalid Mailman Core configuration');
    }
    this.root = root;
    this.auth = `Basic ${Buffer.from(`${options.username}:${options.password}`).toString('base64')}`;
    this.mode = options.mode;
    this.domain = mailingListDomain(options.mode, options.listDomain);
    this.stagePrefix = mailingListStagePrefix(options.mode, options.stageInstance);
  }

  private async call(
    method: string,
    resource: string,
    expected: readonly number[],
    form?: Record<string, unknown>,
  ) {
    const target = new URL(resource, this.root);
    if (target.origin !== this.root.origin || !target.pathname.startsWith(this.root.pathname)) {
      throw new Error('Invalid Mailman Core resource');
    }
    const params =
      form && new URLSearchParams(Object.entries(form).map(([k, v]) => [k, String(v)]));
    let reply: Response;
    try {
      reply = await this.request(target, {
        method,
        headers: { authorization: this.auth, accept: 'application/json' },
        body: params,
        redirect: 'error',
        signal: AbortSignal.timeout(8_000),
      });
    } catch {
      throw new Error('Mailman Core request failed');
    }
    if (!expected.includes(reply.status)) {
      await reply.body?.cancel();
      // API error bodies may identify volunteers or contain request tokens.
      throw new Error(`Unexpected Mailman Core status: ${reply.status}`);
    }
    return reply;
  }

  private list(address: string): { address: string; id: string; resource: string } {
    const canonical = managedListAddress(address);
    const [local, host] = canonical.split('@');
    if (host !== this.domain) throw new Error('Address outside the configured Mailman domain');
    if (this.stagePrefix && !local.startsWith(this.stagePrefix)) {
      throw new Error('Address outside the configured Mailman stage');
    }
    const id = `${local}.${host}`;
    return { address: canonical, id, resource: `lists/${encodeURIComponent(id)}` };
  }

  private async roster(list: ReturnType<MailmanCore['list']>) {
    const members: MailmanMembership[] = [];
    for (const role of [...ROLES, 'nonmember'] as const) {
      // Core 3.3.10 returns the whole roster when count/page are absent.
      const reply = await this.call('GET', `${list.resource}/roster/${role}`, [200]);
      const body: unknown = await reply.json();
      if (!object(body) || typeof body.total_size !== 'number') {
        throw new Error('Invalid Mailman roster');
      }
      const entries: unknown = body.entries ?? [];
      if (!Array.isArray(entries) || entries.length !== body.total_size || body.start !== 0) {
        throw new Error('Incomplete Mailman roster');
      }
      for (const entry of entries) {
        if (
          !object(entry) ||
          entry.list_id !== list.id ||
          entry.role !== role ||
          typeof entry.member_id !== 'string' ||
          !VALID_ID.test(entry.member_id) ||
          typeof entry.email !== 'string'
        ) {
          throw new Error('Unexpected Mailman roster entry');
        }
        const posting =
          typeof entry.moderation_action === 'string' ? entry.moderation_action : undefined;
        if (role === 'nonmember') {
          if (posting && posting !== 'discard' && posting !== 'reject') {
            throw new Error('Unexpected nonmember posting override on a managed list');
          }
        } else {
          members.push({
            id: entry.member_id,
            role,
            email: entry.email,
            posting,
            delivery: typeof entry.delivery_mode === 'string' ? entry.delivery_mode : undefined,
          });
        }
      }
    }
    return members;
  }

  async preview(spec: MailingListSpec) {
    const list = this.list(spec.address);
    // Validate before any HTTP call. Never apply a partial or invalid snapshot.
    planRoster(spec, []);
    const reply = await this.call('GET', list.resource, [200, 404]);
    await reply.body?.cancel();
    const exists = reply.status === 200;
    const operations = planRoster(spec, exists ? await this.roster(list) : []);
    return {
      create: !exists,
      added: operations.filter((o) => o.kind === 'add').length,
      removed: operations.filter((o) => o.kind === 'remove').length,
      updated: operations.filter((o) => o.kind === 'update').length,
    };
  }

  /** Lab only : meme ecriture, mais bornee a un noyau local et a un domaine fictif. */
  async reconcileIsolated(spec: MailingListSpec) {
    if (
      this.mode !== 'lab' ||
      this.root.protocol !== 'http:' ||
      !this.domain.endsWith('.example')
    ) {
      throw new Error('Mailman write path is reserved for a loopback lab with a .example domain');
    }
    await this.applyRoster(spec);
  }

  /**
   * Ecriture reelle : cree la liste ou la fait converger vers le roster resolu, puis verifie
   * que le noyau ne differe plus. Idempotent : rejouer ne change rien. L'appelant decide
   * quand l'ouvrir ; rien ici ne s'active tout seul.
   */
  async reconcile(spec: MailingListSpec) {
    await this.applyRoster(spec);
  }

  /**
   * Un noyau neuf ne connait aucun domaine, et sans domaine declare toute creation de liste
   * echoue : les 19 listes sont refusees sur une pile fraichement installee. On declare donc le
   * seul domaine configure avant d'ecrire, ce qui rend « tout recreer » rejouable depuis un noyau
   * vide sans etape manuelle.
   */
  private async ensureDomain(): Promise<void> {
    if (this.domainReady) return;
    const reply = await this.call('GET', `domains/${encodeURIComponent(this.domain)}`, [200, 404]);
    await reply.body?.cancel();
    if (reply.status === 404) {
      const created = await this.call('POST', 'domains', [201], { mail_host: this.domain });
      await created.body?.cancel();
    }
    this.domainReady = true;
  }

  private async applyRoster(spec: MailingListSpec) {
    await this.ensureDomain();
    const list = this.list(spec.address);
    let operations = planRoster(spec, []);
    const reply = await this.call('GET', list.resource, [200, 404]);
    await reply.body?.cancel();
    if (reply.status === 404) {
      await this.call('POST', 'lists', [201], { fqdn_listname: list.address });
    } else {
      operations = planRoster(spec, await this.roster(list));
    }
    await this.call('PATCH', `${list.resource}/config`, [204], mailmanSettings(spec));
    for (const item of operations) {
      if (item.kind === 'remove') {
        await this.call('DELETE', `members/${item.id}?pre_approved=true&pre_confirmed=true`, [204]);
      } else if (item.kind === 'update') {
        await this.call('PATCH', `members/${item.id}`, [204], {
          delivery_mode: item.delivery,
          moderation_action: item.posting,
        });
      } else {
        const response = await this.call('POST', 'members', [201], {
          list_id: list.id,
          subscriber: item.email,
          role: item.role,
          ...(item.role === 'member'
            ? {
                pre_verified: true,
                pre_confirmed: true,
                pre_approved: true,
                send_welcome_message: false,
                delivery_mode: item.delivery,
              }
            : {}),
        });
        if (item.role === 'member' && item.posting) {
          const id = response.headers.get('location')?.split('/').at(-1);
          if (!id || !VALID_ID.test(id)) throw new Error('Invalid Mailman member location');
          await this.call('PATCH', `members/${id}`, [204], { moderation_action: item.posting });
        }
      }
    }
    if (planRoster(spec, await this.roster(list)).length !== 0) {
      throw new Error('Mailman roster differs after reconciliation');
    }
  }
}
