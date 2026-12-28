import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { REFERENCE_MAILING_LISTS } from '../../../database/mailing-lists-reference.data';
import {
  type ListAudience,
  type ListPolicy,
  type MailingListConfig,
  type OrganizationKind,
  defaultListPolicy,
  listConfigErrors,
  suggestedLocalPart,
  toListRule,
} from './mailing-list-catalog';
import { listAddress, resolveListNamespace } from './mailing-list-namespace';
import { type MailingListSpec } from './mailing-list-plan';
import {
  createMailingListSync,
  type MailingListMailmanPort,
  type PendingMailingList,
  type SyncDatabase,
} from './mailing-list-sync';
import { MailmanCore } from './mailman-core';
import { projectVolunteerLists, type VolunteerListSnapshot } from './volunteer-list-projection';
import {
  type OrganizationRows,
  readVolunteerListOrganization,
} from './volunteer-list-source';
import type {
  CreateMailingListDto,
  MailingListOverview,
  MailingListOverviewEntry,
  MailingListSyncSummary,
  UpdateMailingListDto,
} from './mailing-lists.types';

type TeamRow = {
  id: number;
  name: string;
  code: string;
  organizationKind: OrganizationKind | null;
  parentTeamId: number | null;
  isActive: boolean;
};

type SyncRow = {
  listId: number;
  requested: string;
  processed: string;
  lastResult: string | null;
  lastSyncedAt: string | null;
};

type PreferenceRow = { listId: number; volunteerId: number; delivery: string };

const MANAGER_KINDS: readonly OrganizationKind[] = ['COPIL', 'COMMISSION', 'SUB_COMMISSION'];

/** Jour local de l'organisation : les affectations de bénévoles se lisent en Europe/Paris. */
function parisDate(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function indexById<T extends { id: number }>(rows: readonly T[]): Map<number, T> {
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * Deux drapeaux pour la production, un seul ailleurs.
 *
 * Le drapeau general ouvre le chemin d'ecriture. En mode production il faut en plus
 * `ALEGRIA_MAILMAN_PRODUCTION_WRITE=true` : une variable recopiee depuis la recette, ou un
 * environnement qui herite d'un autre deploiement, ne peut donc pas ecrire dans le noyau de
 * production. Le refus est total (lecture et ecriture) : un port a moitie ouvert n'existe pas.
 */
export function mailmanWriteRefused(
  env: Record<string, string | undefined>,
  mode: string | null,
): boolean {
  if (env.ALEGRIA_MAILMAN_WRITE_ENABLED !== 'true') return true;
  return mode === 'production' && env.ALEGRIA_MAILMAN_PRODUCTION_WRITE !== 'true';
}

@Injectable()
export class MailingListsService {
  constructor(private readonly dataSource: DataSource) {}

  /**
   * Vue complète : configuration enregistrée, adresses de l'environnement, effectifs résolus
   * et raisons de blocage. Aucune adresse personnelle n'est renvoyée, seulement des compteurs.
   */
  async overview(now = new Date()): Promise<MailingListOverview> {
    const projection = await this.project(now);
    return this.assemble(
      projection.namespace,
      projection.entries,
      projection.teams,
      projection.configured,
    );
  }

  /**
   * Listes ouvertes a synchroniser : soit une configuration prete, soit la raison du blocage.
   * Seules les listes ouvertes sont concernees : une liste fermee ne s'installe pas dans Mailman.
   */
  async syncTargets(): Promise<PendingMailingList[]> {
    const { entries, specs } = await this.project();
    return entries
      .filter((entry) => entry.enabled)
      .map((entry) => ({
        listId: entry.id,
        spec: specs.get(entry.id) ?? null,
        blockedReason: entry.blocked[0]?.reason ?? null,
      }));
  }

  /** Enregistre une demande ; le traitement reste a un executeur explicitement active. */
  async requestSync(mode: 'sync' | 'recreate'): Promise<{ runId: number; lists: number }> {
    if (process.env.ALEGRIA_MAILMAN_SYNC_ENABLED !== 'true') {
      throw new ConflictException('synchronisation-non-activee');
    }
    return this.syncWorker().request(mode);
  }

  /** Dernieres demandes et leur etat, sans donnee personnelle. */
  async runSyncPass(): Promise<unknown> {
    return this.syncWorker().runOnce();
  }

  /**
   * Etat de la synchronisation : demandes recentes et battement de la boucle. Une boucle
   * arretee doit se voir, sinon une liste peut rester muette sans que personne ne le sache.
   */
  async syncStatus(
    limit = 10,
    now = new Date(),
  ): Promise<{
    enabled: boolean;
    intervalSeconds: number;
    lastPassAt: string | null;
    lastStatus: string | null;
    stale: boolean;
    runs: unknown[];
  }> {
    const interval = Number(process.env.ALEGRIA_MAILMAN_SYNC_INTERVAL_SECONDS);
    const intervalSeconds = Number.isFinite(interval) && interval >= 15 ? interval : 60;
    const beats = (await this.dataSource.query(
      `SELECT last_pass_at AS "lastPassAt", last_status AS "lastStatus"
         FROM public.mailing_list_sync_heartbeat WHERE singleton`,
    )) as { lastPassAt: Date | string; lastStatus: string }[];
    const lastPassAt = beats[0]?.lastPassAt ? new Date(beats[0].lastPassAt) : null;
    const runs = (await this.dataSource.query(
      `SELECT id, mode, status, requested_at AS "requestedAt", started_at AS "startedAt",
              finished_at AS "finishedAt", lists_total AS "listsTotal",
              lists_done AS "listsDone", error_code AS "errorCode"
         FROM public.mailing_list_sync_runs ORDER BY id DESC LIMIT $1::int`,
      [limit],
    )) as unknown[];
    return {
      enabled: process.env.ALEGRIA_MAILMAN_SYNC_ENABLED === 'true',
      intervalSeconds,
      lastPassAt: lastPassAt ? lastPassAt.toISOString() : null,
      lastStatus: beats[0]?.lastStatus ?? null,
      // Trois intervalles sans passage : la boucle est consideree comme arretee.
      stale: !lastPassAt || now.getTime() - lastPassAt.getTime() > intervalSeconds * 3000,
      runs,
    };
  }

  private syncWorker() {
    return createMailingListSync({
      database: this.syncDatabase(),
      port: this.mailmanPort(),
      readLists: () => this.syncTargets(),
    });
  }

  /**
   * Le port Mailman refuse par defaut. Il ne s'ouvre que si l'exploitation pose
   * explicitement `ALEGRIA_MAILMAN_WRITE_ENABLED=true`, avec une configuration complete et
   * un espace de noms resolvable : une ouverture demandee a moitie laisse le port ferme
   * plutot que de fabriquer un demi-executeur.
   */
  private mailmanPort(): MailingListMailmanPort {
    const refuse = async (): Promise<never> => {
      throw new Error('Mailman write path is not enabled');
    };
    if (mailmanWriteRefused(process.env, resolveListNamespace().mode)) {
      return { preview: refuse, reconcile: refuse };
    }
    const namespace = resolveListNamespace();
    const endpoint = process.env.ALEGRIA_MAILMAN_CORE_URL?.trim() ?? '';
    const username = process.env.ALEGRIA_MAILMAN_CORE_USER?.trim() ?? '';
    const password = process.env.ALEGRIA_MAILMAN_CORE_PASSWORD ?? '';
    if (!namespace.ready || !endpoint || !username || !password) {
      return { preview: refuse, reconcile: refuse };
    }
    const core = new MailmanCore({
      mode: namespace.mode!,
      ...(namespace.instance ? { stageInstance: namespace.instance } : {}),
      endpoint,
      username,
      password,
      listDomain: namespace.domain!,
    });
    return {
      preview: (spec) => core.preview(spec),
      reconcile: (spec) => core.reconcile(spec),
    };
  }

  private syncDatabase(): SyncDatabase {
    return {
      query: async (statement: string, parameters?: unknown[]) =>
        this.dataSource.query(statement, parameters),
      transaction: async (run) =>
        this.dataSource.transaction(async (manager) =>
          run({
            query: async (statement: string, parameters?: unknown[]) =>
              manager.query(statement, parameters),
          }),
        ),
    };
  }

  /** Projection partagee par l'ecran et la synchronisation : aucune divergence possible. */
  private async project(now = new Date()): Promise<{
    namespace: ReturnType<typeof resolveListNamespace>;
    entries: MailingListOverviewEntry[];
    specs: Map<number, MailingListSpec | null>;
    teams: TeamRow[];
    configured: Set<number>;
  }> {
    const namespace = resolveListNamespace();
    const configs = await this.readConfigs();
    const preferences = await this.readPreferences();
    const syncRows = await this.readSyncState();
    const teams = await this.readTeams();
    const verified = await this.readVerifiedAddresses();
    const org = await readVolunteerListOrganization(
      async (statement) => (await this.dataSource.query(statement)) as OrganizationRows[],
      { date: parisDate(now), rules: [], preferences: [], verifiedByVolunteerId: verified },
    );
    const teamById = indexById(teams);
    const syncByList = new Map(syncRows.map((row) => [row.listId, row]));
    const configured = new Set(configs.map((config) => config.teamId));

    const specs = new Map<number, MailingListSpec | null>();
    const entries = configs.map((config) =>
      this.entry(config, teamById, syncByList.get(config.id), namespace),
    );
    if (!namespace.ready) {
      return { namespace, entries, specs, teams, configured };
    }

    const projectable: MailingListConfig[] = [];
    const positions: number[] = [];
    configs.forEach((config, position) => {
      const problem = this.organizationProblem(config, teamById);
      if (problem) {
        entries[position].excluded = [];
        entries[position].blocked = [{ reason: problem, count: 1 }];
        return;
      }
      projectable.push(config);
      positions.push(position);
    });

    const addressByList = new Map(
      configs.map((config) => [config.id, listAddress(config.localPart, namespace)]),
    );
    const snapshot: VolunteerListSnapshot = {
      ...org,
      rules: projectable.map((config) => toListRule(config, addressByList.get(config.id) as string)),
      preferences: preferences.map((row) => ({
        address: addressByList.get(row.listId) as string,
        volunteerId: row.volunteerId,
        delivery: row.delivery as 'regular' | 'plaintext_digests',
      })),
    };
    let projected: ReturnType<typeof projectVolunteerLists>;
    try {
      projected = projectVolunteerLists(snapshot);
    } catch {
      // Un instantané incohérent (organigramme ou affectation hors périmètre) ne doit pas
      // rendre la page inutilisable : chaque liste concernée est signalée comme bloquée.
      for (const position of positions) {
        entries[position].ready = false;
        entries[position].recipients = null;
        entries[position].managers = 0;
        entries[position].excluded = [];
        entries[position].blocked = [{ reason: 'instantane-incoherent', count: 1 }];
      }
      return { namespace, entries, specs, teams, configured };
    }
    projected.forEach((result, index) => {
      const position = positions[index];
      const entry = entries[position];
      specs.set(configs[position].id, result.ready ? result.spec : null);
      if (result.ready) {
        entry.ready = true;
        entry.recipients = result.spec.recipients.length;
        entry.managers = result.spec.managers.length;
        entry.blocked = [];
        entry.excluded = result.excluded.map((reason) => ({ ...reason }));
      } else {
        entry.ready = false;
        entry.recipients = null;
        entry.managers = 0;
        entry.blocked = result.reasons.map((reason) => ({ ...reason }));
      }
    });
    return { namespace, entries, specs, teams, configured };
  }

  async create(dto: CreateMailingListDto): Promise<{ id: number; localPart: string }> {
    if (!Number.isSafeInteger(dto.teamId) || dto.teamId <= 0) {
      throw new BadRequestException('equipe-inconnue');
    }
    const teams = await this.readTeams();
    const teamById = indexById(teams);
    const team = teamById.get(dto.teamId);
    if (!team) throw new NotFoundException('equipe-inconnue');
    if (!team.organizationKind) throw new BadRequestException('equipe-hors-organigramme');

    const managerTeamId = dto.managerTeamId ?? team.id;
    const manager = teamById.get(managerTeamId);
    if (!manager) throw new BadRequestException('gestionnaire-inconnu');
    const defaults = defaultListPolicy(team.organizationKind);
    const policy = dto.policy ?? defaults.policy;
    const audience = dto.audience ?? defaults.audience;
    const localPart = dto.localPart ?? suggestedLocalPart(team.code);
    this.assertConfig({
      localPart,
      policy,
      audience,
      teamKind: team.organizationKind,
      managerKind: manager.organizationKind ?? 'TEAM',
      managerInChain: this.isInChain(team.id, managerTeamId, teamById),
    });

    const created = await this.insertList({
      teamId: team.id,
      localPart,
      policy,
      audience,
      managerTeamId,
      includeManagersInAudience: dto.includeManagersInAudience ?? true,
      weeklyDigestEnabled: dto.weeklyDigestEnabled ?? false,
    });
    return created;
  }

  async update(id: number, dto: UpdateMailingListDto): Promise<{ id: number }> {
    const config = await this.readConfig(id);
    const teams = await this.readTeams();
    const teamById = indexById(teams);
    const team = teamById.get(config.teamId);
    if (!team) throw new NotFoundException('equipe-inconnue');
    const manager = teamById.get(config.managerTeamId);
    const policy = dto.policy ?? config.policy;
    const audience = dto.audience ?? config.audience;
    this.assertConfig({
      localPart: config.localPart,
      policy,
      audience,
      teamKind: team.organizationKind ?? 'TEAM',
      managerKind: manager?.organizationKind ?? 'TEAM',
      managerInChain: this.isInChain(team.id, config.managerTeamId, teamById),
    });
    await this.dataSource.query(
      `UPDATE public.mailing_lists
          SET policy = $2::varchar,
              audience = $3::varchar,
              include_managers_in_audience = $4::boolean,
              weekly_digest_enabled = $5::boolean,
              updated_at = now()
        WHERE id = $1::int`,
      [
        id,
        policy,
        audience,
        dto.includeManagersInAudience ?? config.includeManagersInAudience,
        dto.weeklyDigestEnabled ?? config.weeklyDigestEnabled,
      ],
    );
    return { id };
  }

  /**
   * Ouverture de l'envoi, séparée de la configuration : une liste bloquée ne peut pas être
   * ouverte, et la raison est renvoyée telle quelle.
   */
  async setEnabled(id: number, enabled: boolean): Promise<{ id: number; enabled: boolean }> {
    const config = await this.readConfig(id);
    if (enabled) {
      const overview = await this.overview();
      const entry = overview.lists.find((candidate) => candidate.id === id);
      if (!entry?.ready) {
        throw new ConflictException({
          error: 'liste-non-prete',
          reasons: entry?.blocked ?? [{ reason: 'espace-adresses-indisponible', count: 1 }],
        });
      }
    }
    await this.dataSource.query(
      `UPDATE public.mailing_lists SET enabled = $2::boolean, updated_at = now() WHERE id = $1::int`,
      [id, enabled],
    );
    return { id: config.id, enabled };
  }

  /** Retrait réservé à une liste jamais synchronisée et fermée : aucune suppression d'historique. */
  async remove(id: number): Promise<{ deleted: true }> {
    const config = await this.readConfig(id);
    const [state] = (await this.dataSource.query(
      'SELECT requested::text, last_synced_at FROM public.mailing_list_sync_state WHERE list_id = $1::int',
      [id],
    )) as { requested: string; last_synced_at: string | null }[];
    if (config.enabled) throw new ConflictException('liste-ouverte');
    if (state && (Number(state.requested) > 0 || state.last_synced_at)) {
      throw new ConflictException('liste-deja-synchronisee');
    }
    await this.dataSource.query('DELETE FROM public.mailing_lists WHERE id = $1::int', [id]);
    return { deleted: true };
  }

  /**
   * Installe les listes de référence manquantes (une par commission et sous-commission).
   * Idempotent : relancer l'action ne crée aucun doublon et ne modifie aucune configuration.
   */
  async ensureReferenceLists(): Promise<{ created: number }> {
    let created = 0;
    for (const list of REFERENCE_MAILING_LISTS) {
      const rows = (await this.dataSource.query(
        `INSERT INTO public.mailing_lists
           (team_id, local_part, policy, audience, manager_team_id,
            include_managers_in_audience, weekly_digest_enabled, enabled)
         SELECT t.id, $1::varchar, $2::varchar, $3::varchar, m.id, true, false, false
           FROM public.volunteer_teams t
           JOIN public.volunteer_teams m ON m.code = $4::varchar
          WHERE t.code = $5::varchar
            AND NOT EXISTS (SELECT 1 FROM public.mailing_lists l WHERE l.local_part = $1::varchar)
         RETURNING id`,
        [list.localPart, list.policy, list.audience, list.managerTeamCode, list.teamCode],
      )) as { id: number }[];
      created += rows.length;
    }
    await this.dataSource.query(
      `INSERT INTO public.mailing_list_sync_state (list_id)
       SELECT l.id FROM public.mailing_lists l
       ON CONFLICT (list_id) DO NOTHING`,
    );
    return { created };
  }

  private async insertList(input: {
    teamId: number;
    localPart: string;
    policy: string;
    audience: string;
    managerTeamId: number;
    includeManagersInAudience: boolean;
    weeklyDigestEnabled: boolean;
  }): Promise<{ id: number; localPart: string }> {
    try {
      const rows = (await this.dataSource.query(
        `INSERT INTO public.mailing_lists
           (team_id, local_part, policy, audience, manager_team_id,
            include_managers_in_audience, weekly_digest_enabled, enabled)
         VALUES ($1::int, $2::varchar, $3::varchar, $4::varchar, $5::int, $6::boolean, $7::boolean, false)
         RETURNING id`,
        [
          input.teamId,
          input.localPart,
          input.policy,
          input.audience,
          input.managerTeamId,
          input.includeManagersInAudience,
          input.weeklyDigestEnabled,
        ],
      )) as { id: number }[];
      await this.dataSource.query(
        `INSERT INTO public.mailing_list_sync_state (list_id) VALUES ($1::int)
         ON CONFLICT (list_id) DO NOTHING`,
        [rows[0].id],
      );
      return { id: rows[0].id, localPart: input.localPart };
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        throw new ConflictException('alias-deja-utilise');
      }
      throw error;
    }
  }

  private assertConfig(input: Parameters<typeof listConfigErrors>[0]): void {
    const errors = listConfigErrors(input);
    if (errors.length) throw new BadRequestException({ error: 'configuration-invalide', errors });
  }

  private entry(
    config: MailingListConfig,
    teamById: Map<number, TeamRow>,
    sync: SyncRow | undefined,
    namespace: ReturnType<typeof resolveListNamespace>,
  ): MailingListOverviewEntry {
    const team = teamById.get(config.teamId);
    const manager = teamById.get(config.managerTeamId);
    return {
      id: config.id,
      teamId: config.teamId,
      teamName: team?.name ?? '',
      teamKind: (team?.organizationKind ?? 'TEAM') as OrganizationKind,
      parentTeamId: team?.parentTeamId ?? null,
      localPart: config.localPart,
      address: namespace.ready ? listAddress(config.localPart, namespace) : null,
      policy: config.policy,
      audience: config.audience,
      managerTeamId: config.managerTeamId,
      managerTeamName: manager?.name ?? '',
      includeManagersInAudience: config.includeManagersInAudience,
      weeklyDigestEnabled: config.weeklyDigestEnabled,
      enabled: config.enabled,
      ready: false,
      recipients: null,
      managers: 0,
      excluded: [],
      blocked: namespace.ready ? [] : [{ reason: 'espace-adresses-indisponible', count: 1 }],
      sync: this.syncSummary(sync),
    };
  }

  private syncSummary(sync: SyncRow | undefined): MailingListSyncSummary {
    const requested = Number(sync?.requested ?? 0);
    const processed = Number(sync?.processed ?? 0);
    return {
      requested,
      processed,
      pending: requested > processed,
      lastResult: sync?.lastResult ?? null,
      lastSyncedAt: sync?.lastSyncedAt ? new Date(sync.lastSyncedAt).toISOString() : null,
    };
  }

  private assemble(
    namespace: ReturnType<typeof resolveListNamespace>,
    lists: MailingListOverviewEntry[],
    teams: readonly TeamRow[] = [],
    configured: ReadonlySet<number> = new Set<number>(),
  ): MailingListOverview {
    return {
      namespace: {
        ready: namespace.ready,
        mode: namespace.mode,
        domain: namespace.domain,
        instance: namespace.instance,
        error: namespace.error,
      },
      lists,
      candidates: teams
        .filter((team) => team.organizationKind && !configured.has(team.id))
        .map((team) => ({
          teamId: team.id,
          name: team.name,
          kind: team.organizationKind as OrganizationKind,
          parentTeamId: team.parentTeamId,
        })),
      totals: {
        configured: lists.length,
        enabled: lists.filter((list) => list.enabled).length,
        ready: lists.filter((list) => list.ready).length,
        blocked: lists.filter((list) => list.blocked.length > 0).length,
      },
    };
  }

  /** Un nœud hors organigramme est signalé, jamais projeté avec un roster partiel. */
  private organizationProblem(
    config: MailingListConfig,
    teamById: Map<number, TeamRow>,
  ): string | null {
    const team = teamById.get(config.teamId);
    const manager = teamById.get(config.managerTeamId);
    if (!team || !team.organizationKind) return 'equipe-hors-organigramme';
    if (!manager || !manager.organizationKind || !MANAGER_KINDS.includes(manager.organizationKind)) {
      return 'gestionnaire-hors-organigramme';
    }
    if (!this.isInChain(team.id, manager.id, teamById)) return 'gestionnaire-hors-branche';
    return null;
  }

  private isInChain(
    teamId: number,
    managerTeamId: number,
    teamById: Map<number, TeamRow>,
  ): boolean {
    let current: TeamRow | undefined = teamById.get(teamId);
    const seen = new Set<number>();
    while (current && !seen.has(current.id)) {
      if (current.id === managerTeamId) return true;
      seen.add(current.id);
      current = current.parentTeamId === null ? undefined : teamById.get(current.parentTeamId);
    }
    return false;
  }

  private async readTeams(): Promise<TeamRow[]> {
    return (await this.dataSource.query(
      `SELECT id, name, code, organization_kind AS "organizationKind",
              parent_team_id AS "parentTeamId", "isActive"
         FROM public.volunteer_teams`,
    )) as TeamRow[];
  }

  private async readConfigs(): Promise<MailingListConfig[]> {
    const rows = (await this.dataSource.query(
      `SELECT id, team_id AS "teamId", local_part AS "localPart", policy, audience,
              manager_team_id AS "managerTeamId",
              include_managers_in_audience AS "includeManagersInAudience",
              weekly_digest_enabled AS "weeklyDigestEnabled", enabled
         FROM public.mailing_lists ORDER BY id`,
    )) as MailingListConfig[];
    return rows.map((row) => ({
      ...row,
      policy: row.policy as ListPolicy,
      audience: row.audience as ListAudience,
    }));
  }

  private async readConfig(id: number): Promise<MailingListConfig> {
    const rows = (await this.dataSource.query(
      `SELECT id, team_id AS "teamId", local_part AS "localPart", policy, audience,
              manager_team_id AS "managerTeamId",
              include_managers_in_audience AS "includeManagersInAudience",
              weekly_digest_enabled AS "weeklyDigestEnabled", enabled
         FROM public.mailing_lists WHERE id = $1::int`,
      [id],
    )) as MailingListConfig[];
    if (!rows[0]) throw new NotFoundException('liste-inconnue');
    return rows[0];
  }

  private async readPreferences(): Promise<PreferenceRow[]> {
    return (await this.dataSource.query(
      `SELECT list_id AS "listId", volunteer_id AS "volunteerId", delivery
         FROM public.mailing_list_delivery_preferences`,
    )) as PreferenceRow[];
  }

  private async readSyncState(): Promise<SyncRow[]> {
    return (await this.dataSource.query(
      `SELECT list_id AS "listId", requested::text, processed::text,
              last_result AS "lastResult", last_synced_at AS "lastSyncedAt"
         FROM public.mailing_list_sync_state`,
    )) as SyncRow[];
  }

  /**
   * Preuve d'adresse : le compte lié du bénévole, actif, et rien d'autre. Le champ libre
   * `volunteers.email` n'est jamais lu ici.
   */
  private async readVerifiedAddresses(): Promise<Map<number, string>> {
    const rows = (await this.dataSource.query(
      `SELECT v.id AS "volunteerId", lower(u.email) AS email
         FROM public.volunteers v
         JOIN public.users u ON u.id = v.user_id
        WHERE u."isActive" = true AND u.email IS NOT NULL AND position('@' in u.email) > 1`,
    )) as { volunteerId: number; email: string }[];
    return new Map(rows.map((row) => [Number(row.volunteerId), row.email]));
  }
}
