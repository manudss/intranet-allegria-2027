import { type MailingListSpec, managedListAddress, planRoster } from './mailing-list-plan';
import { MailmanCore, type MailmanCoreOptions } from './mailman-core';
import type { VolunteerMailingMutationPublisher } from './volunteer-mailing-mutation.interceptor';

export interface RehearsalQuery {
  query(statement: string, parameters?: unknown[]): Promise<unknown>;
}

export interface RehearsalDatabase extends RehearsalQuery {
  transaction<T>(run: (connection: RehearsalQuery) => Promise<T>): Promise<T>;
}

export type RehearsalResult = 'up-to-date' | 'busy' | 'processed';

/** Separate, explicit setup for disposable databases. Not an application migration. */
export const rehearsalSchema = `CREATE TABLE IF NOT EXISTS public.volunteer_mailing_rehearsal (
  fixture_id text PRIMARY KEY,
  requested bigint NOT NULL DEFAULT 0 CHECK (requested >= 0),
  processed bigint NOT NULL DEFAULT 0 CHECK (processed >= 0 AND processed <= requested)
)`;

const enqueue = `INSERT INTO public.volunteer_mailing_rehearsal(fixture_id, requested)
VALUES ($1, 1) ON CONFLICT (fixture_id) DO UPDATE
SET requested = volunteer_mailing_rehearsal.requested + 1`;

function first<T>(rows: unknown): T | undefined {
  if (!Array.isArray(rows) || rows.length > 1) throw new Error('Invalid rehearsal database result');
  return rows[0] as T | undefined;
}

export function prepareVolunteerMailingRehearsal(options: {
  enabled?: boolean;
  fixtureId: string;
  database: RehearsalDatabase;
  mailman: MailmanCoreOptions;
  readAuthorizedLists: (connection: RehearsalQuery) => Promise<readonly MailingListSpec[]>;
  allowedListAddresses: readonly string[];
  allowedRecipientAddresses: readonly string[];
}) {
  // No client, SQL, timer or automatic network work on the application path by default.
  if (options.enabled !== true) return undefined;
  if (!/^[a-z0-9-]{1,32}$/.test(options.fixtureId) || options.mailman.mode !== 'lab') {
    throw new Error('Volunteer mailing rehearsal requires an explicit lab fixture');
  }
  const domain = options.mailman.listDomain;
  const core = new MailmanCore(options.mailman);
  const lists = new Set(options.allowedListAddresses.map(managedListAddress));
  const recipients = new Set(options.allowedRecipientAddresses.map((s) => s.toLowerCase()));
  if (
    !lists.size ||
    [...lists].some((address) => address.split('@')[1] !== domain) ||
    !recipients.size ||
    [...recipients].some((address) => !/^[a-z0-9-]+@[a-z0-9.-]+\.example$/.test(address))
  ) {
    throw new Error('Volunteer mailing rehearsal requires exact fictitious allowlists');
  }
  const { database, fixtureId, readAuthorizedLists } = options;
  const requestRepair = async () => {
    await database.query(enqueue, [fixtureId]);
  };
  const publisher: VolunteerMailingMutationPublisher = { markDirty: requestRepair };

  const runOnce = (): Promise<RehearsalResult> =>
    database.transaction(async (connection) => {
      // Serialize only workers. The mutation publisher does not take this lock.
      const lock = first<{ locked: boolean }>(
        await connection.query(
          `SELECT pg_try_advisory_xact_lock(hashtext('alegria-mailing-rehearsal'), hashtext($1)) AS locked`,
          [fixtureId],
        ),
      );
      if (!lock?.locked) return 'busy';
      const state = first<{ requested: string; processed: string }>(
        await connection.query(
          `SELECT requested::text, processed::text FROM public.volunteer_mailing_rehearsal WHERE fixture_id = $1`,
          [fixtureId],
        ),
      );
      if (!state || state.requested === state.processed) return 'up-to-date';
      const specs = await readAuthorizedLists(connection);
      const remaining = new Set(lists);
      for (const spec of specs) {
        if (
          !remaining.delete(managedListAddress(spec.address)) ||
          [...spec.recipients.map((r) => r.email), ...spec.managers].some(
            (address) => !recipients.has(address.toLowerCase()),
          )
        ) {
          throw new Error('Volunteer mailing rehearsal snapshot is outside its exact allowlists');
        }
        planRoster(spec, []);
      }
      if (remaining.size) throw new Error('Volunteer mailing rehearsal snapshot is incomplete');
      for (const spec of specs) await core.reconcileIsolated(spec);
      // A new request during this run remains pending. A failure or restart before this
      // commit leaves this generation pending; Mailman reconciles by reading the real roster.
      await connection.query(
        `UPDATE public.volunteer_mailing_rehearsal SET processed = $2::bigint WHERE fixture_id = $1`,
        [fixtureId, state.requested],
      );
      return 'processed';
    });

  /** On an explicitly enabled fixture boot, re-read the source even if the ledger is clean. */
  const recoverAtStartup = async () => {
    await requestRepair();
    if ((await runOnce()) !== 'processed') {
      throw new Error('Volunteer mailing rehearsal startup repair is not confirmed');
    }
  };

  return { publisher, runOnce, requestRepair, recoverAtStartup };
}
