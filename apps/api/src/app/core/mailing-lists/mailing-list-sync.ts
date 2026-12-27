import type { MailingListSpec } from './mailing-list-plan';

/**
 * Port Mailman injecté : le worker ne connaît ni HTTP ni le noyau. Le vrai adaptateur
 * (`MailmanCore`) reste refusé hors du banc local tant que l'ouverture n'est pas décidée ;
 * c'est l'appelant qui choisit ce qu'il injecte.
 */
export interface MailingListMailmanPort {
  /** Lecture seule : ce que la synchronisation changerait. */
  preview(spec: MailingListSpec): Promise<{
    create: boolean;
    added: number;
    removed: number;
    updated: number;
  }>;
  /** Crée la liste ou la fait converger. Idempotent : rejouer ne change rien. */
  reconcile(spec: MailingListSpec): Promise<void>;
}

export interface SyncConnection {
  query(statement: string, parameters?: unknown[]): Promise<unknown>;
}

export interface SyncDatabase extends SyncConnection {
  transaction<T>(run: (connection: SyncConnection) => Promise<T>): Promise<T>;
}

/** Liste à synchroniser : soit une configuration prête, soit une raison de blocage. */
export interface PendingMailingList {
  listId: number;
  spec: MailingListSpec | null;
  blockedReason: string | null;
}

export type SyncOutcome =
  | { status: 'busy' }
  | { status: 'up-to-date' }
  | {
      status: 'done';
      runId: number;
      mode: string;
      reconciled: number;
      unchanged: number;
      blocked: number;
      failed: number;
    };

const first = <T>(rows: unknown): T | undefined => {
  if (!Array.isArray(rows) || rows.length > 1) throw new Error('Unexpected sync database result');
  return rows[0] as T | undefined;
};

const runInsert = `INSERT INTO public.mailing_list_sync_runs (mode, status, lists_total)
  VALUES ($1::varchar, 'pending', $2::int) RETURNING id`;

const bumpGenerations = `UPDATE public.mailing_list_sync_state
  SET requested = requested + 1 WHERE list_id = ANY($1::int[])`;

const takeRun = `SELECT id, mode FROM public.mailing_list_sync_runs
  WHERE status = 'pending' ORDER BY id LIMIT 1`;

const markDone = `UPDATE public.mailing_list_sync_state
  SET processed = requested, last_result = $2::varchar, last_error_code = NULL, last_synced_at = now()
  WHERE list_id = $1::int`;

const markBlocked = `UPDATE public.mailing_list_sync_state
  SET processed = requested, last_result = 'blocked', last_error_code = $2::varchar
  WHERE list_id = $1::int`;

const heartbeat = `INSERT INTO public.mailing_list_sync_heartbeat
  (singleton, last_pass_at, last_status, last_error_code)
  VALUES (true, now(), $1::varchar, $2::varchar)
  ON CONFLICT (singleton) DO UPDATE
  SET last_pass_at = now(), last_status = excluded.last_status,
      last_error_code = excluded.last_error_code`;

const markFailed = `UPDATE public.mailing_list_sync_state
  SET last_result = 'failed', last_error_code = $2::varchar
  WHERE list_id = $1::int`;

/**
 * Synchronisation des listes vers Mailman, rejouable.
 *
 * - Une demande (`request`) crée une exécution et incrémente une génération par liste : rien
 *   n'est perdu si le processus s'arrête, la génération reste à traiter.
 * - Une exécution (`runOnce`) prend un verrou consultatif PostgreSQL, traite la plus ancienne
 *   demande en attente, puis marque les générations traitées seulement après succès. Mailman
 *   converge par lecture de son propre roster, donc un rejeu après incident ne duplique rien.
 * - Une liste bloquée n'écrit rien et n'empêche pas les autres : la raison est conservée.
 */
export function createMailingListSync(options: {
  database: SyncDatabase;
  port: MailingListMailmanPort;
  readLists: (connection: SyncConnection) => Promise<readonly PendingMailingList[]>;
}) {
  const { database, port, readLists } = options;

  const request = (mode: 'sync' | 'recreate') =>
    database.transaction(async (connection) => {
      const lists = await readLists(connection);
      const ids = lists.map((list) => list.listId);
      if (ids.length) await connection.query(bumpGenerations, [ids]);
      const run = first<{ id: number }>(await connection.query(runInsert, [mode, ids.length]));
      if (!run) throw new Error('Mailing list sync request was not recorded');
      return { runId: run.id, lists: ids.length };
    });

  const runOnce = (): Promise<SyncOutcome> =>
    database.transaction(async (connection) => {
      // Un seul worker à la fois ; le verrou tombe avec la transaction.
      const lock = first<{ locked: boolean }>(
        await connection.query(
          `SELECT pg_try_advisory_xact_lock(hashtext('alegria-mailing-sync')) AS locked`,
        ),
      );
      if (!lock?.locked) return { status: 'busy' };

      const run = first<{ id: number; mode: string }>(await connection.query(takeRun));
      if (!run) {
        // Le passage a eu lieu, meme sans rien a faire : c'est ce qui prouve que la boucle vit.
        await connection.query(heartbeat, ['idle', null]);
        return { status: 'up-to-date' };
      }
      await connection.query(
        `UPDATE public.mailing_list_sync_runs SET status = 'running', started_at = now() WHERE id = $1::int`,
        [run.id],
      );

      const lists = await readLists(connection);
      let reconciled = 0;
      let unchanged = 0;
      let blocked = 0;
      let failed = 0;
      for (const list of lists) {
        if (!list.spec) {
          blocked += 1;
          await connection.query(markBlocked, [list.listId, list.blockedReason ?? 'liste-non-prete']);
          continue;
        }
        try {
          const preview = await port.preview(list.spec);
          if (!preview.create && !preview.added && !preview.removed && !preview.updated) {
            unchanged += 1;
            await connection.query(markDone, [list.listId, 'up-to-date']);
            continue;
          }
          await port.reconcile(list.spec);
          reconciled += 1;
          await connection.query(markDone, [list.listId, preview.create ? 'created' : 'updated']);
        } catch {
          // Échec isolé : la génération reste à traiter, les autres listes continuent.
          failed += 1;
          await connection.query(markFailed, [list.listId, 'echec-mailman']);
        }
      }
      await connection.query(
        `UPDATE public.mailing_list_sync_runs
            SET status = $2::varchar, finished_at = now(), lists_total = $3::int, lists_done = $4::int
          WHERE id = $1::int`,
        [run.id, failed ? 'failed' : 'done', lists.length, reconciled + unchanged],
      );
      await connection.query(heartbeat, [failed ? 'failed' : 'ok', failed ? 'echec-mailman' : null]);
      return { status: 'done', runId: run.id, mode: run.mode, reconciled, unchanged, blocked, failed };
    });

  return { request, runOnce };
}
