import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import type { MailingListSpec } from './mailing-list-plan';
import {
  createMailingListSync,
  type PendingMailingList,
  type SyncConnection,
  type SyncDatabase,
} from './mailing-list-sync';
import { MAILING_LISTS_SCHEMA } from '../../../database/mailing-lists.schema';

const spec = (address: string): MailingListSpec => ({
  address,
  displayName: 'Logistique',
  policy: 'moderated-broadcast',
  weeklyDigestEnabled: false,
  recipients: [{ email: 'membre@example.test', delivery: 'regular' }],
  managers: ['membre@example.test'],
});

const HEARTBEAT = `CREATE TABLE IF NOT EXISTS mailing_list_sync_heartbeat (
  singleton boolean PRIMARY KEY DEFAULT true, last_pass_at timestamptz NOT NULL,
  last_status varchar(16) NOT NULL, last_error_code varchar(40))`;

const commission = spec('alegria-logistique@lists.alegria.example');
const transport = spec('alegria-logistique-transport@lists.alegria.example');

async function fixture(lists: readonly PendingMailingList[]) {
  const db = new PGlite();
  await db.exec(`
    CREATE TABLE volunteer_teams(id int PRIMARY KEY, name text, code text, organization_kind text,
      parent_team_id int, "isActive" bool);
    CREATE TABLE volunteers(id int PRIMARY KEY, user_id int);
  `);
  for (const statement of MAILING_LISTS_SCHEMA) await db.exec(statement);
  await db.exec(HEARTBEAT);
  await db.exec(`INSERT INTO volunteer_teams VALUES (11,'Logistique','ORG_LOGISTIQUE','COMMISSION',NULL,true);`);
  await db.exec(`INSERT INTO mailing_lists
    (id, team_id, local_part, policy, audience, manager_team_id, include_managers_in_audience,
     weekly_digest_enabled, enabled)
    VALUES (1, 11, 'alegria-logistique', 'moderated-broadcast', 'team-and-descendants', 11, true, false, true)`);
  await db.exec(`INSERT INTO mailing_list_sync_state (list_id) VALUES (1)`);

  const connection: SyncConnection = {
    query: async (statement: string, parameters: unknown[] = []) =>
      (await db.query(statement, parameters)).rows,
  };
  const database: SyncDatabase = {
    query: connection.query,
    transaction: async (run) => {
      await db.exec('BEGIN');
      try {
        const value = await run(connection);
        await db.exec('COMMIT');
        return value;
      } catch (error) {
        await db.exec('ROLLBACK');
        throw error;
      }
    },
  };
  // Port factice qui se souvient de ce qu'il a deja applique, comme le roster de Mailman.
  const calls: string[] = [];
  const applied = new Set<string>();
  const port = {
    preview: async (item: MailingListSpec) => {
      calls.push('preview:' + item.address);
      const create = !applied.has(item.address);
      return { create, added: create ? 1 : 0, removed: 0, updated: 0 };
    },
    reconcile: async (item: MailingListSpec) => {
      calls.push('reconcile:' + item.address);
      applied.add(item.address);
    },
  };
  const sync = createMailingListSync({ database, port, readLists: async () => lists });
  /** Simule une instance Mailman vide, comme au moment d'une reconstruction. */
  const emptyInstance = () => applied.clear();
  return { db, sync, calls, emptyInstance };
}

const state = async (db: PGlite) =>
  (
    await db.query<{
      requested: string;
      processed: string;
      last_result: string | null;
      last_error_code: string | null;
    }>('SELECT requested::text, processed::text, last_result, last_error_code FROM mailing_list_sync_state ORDER BY list_id')
  ).rows;

const runs = async (db: PGlite) =>
  (
    await db.query<{ status: string; mode: string; lists_total: number; lists_done: number }>(
      'SELECT status, mode, lists_total, lists_done FROM mailing_list_sync_runs ORDER BY id',
    )
  ).rows;

describe('Synchronisation des listes', () => {
  it('ne fait rien tant qu’aucune demande n’est enregistrée', async () => {
    const { db, sync } = await fixture([{ listId: 1, spec: commission, blockedReason: null }]);
    try {
      expect(await sync.runOnce()).toEqual({ status: 'up-to-date' });
      const beat = (
        await db.query<{ last_status: string }>('SELECT last_status FROM mailing_list_sync_heartbeat')
      ).rows;
      expect(beat).toEqual([{ last_status: 'idle' }]);
      expect(await state(db)).toEqual([
        { requested: '0', processed: '0', last_result: null, last_error_code: null },
      ]);
    } finally {
      await db.close();
    }
  });

  it('crée la liste, marque la génération traitée et ne rejoue pas', async () => {
    const { db, sync, calls } = await fixture([{ listId: 1, spec: commission, blockedReason: null }]);
    try {
      const requested = await sync.request('sync');
      expect(requested.lists).toBe(1);
      const outcome = await sync.runOnce();
      expect(outcome).toMatchObject({ status: 'done', reconciled: 1, unchanged: 0, failed: 0 });
      expect(calls).toEqual(['preview:' + commission.address, 'reconcile:' + commission.address]);
      expect(await state(db)).toEqual([
        { requested: '1', processed: '1', last_result: 'created', last_error_code: null },
      ]);
      expect(await runs(db)).toEqual([{ status: 'done', mode: 'sync', lists_total: 1, lists_done: 1 }]);
      // Rien de neuf : la deuxième exécution ne fait rien.
      expect(await sync.runOnce()).toEqual({ status: 'up-to-date' });
      const beat = (
        await db.query<{ last_status: string }>('SELECT last_status FROM mailing_list_sync_heartbeat')
      ).rows;
      expect(beat).toEqual([{ last_status: 'idle' }]);
    } finally {
      await db.close();
    }
  });

  it('signale une liste sans changement sans réécrire', async () => {
    const { db, sync, calls } = await fixture([{ listId: 1, spec: commission, blockedReason: null }]);
    try {
      await sync.request('sync');
      await sync.runOnce();
      await sync.request('sync');
      const second = await sync.runOnce();
      expect(second).toMatchObject({ status: 'done', reconciled: 0, unchanged: 1 });
      expect(calls.filter((call) => call.startsWith('reconcile:'))).toHaveLength(1);
      expect((await state(db))[0].last_result).toBe('up-to-date');
    } finally {
      await db.close();
    }
  });

  it('bloque une liste non prête sans empêcher les autres', async () => {
    const { db, sync, calls } = await fixture([
      { listId: 1, spec: null, blockedReason: 'unverified-manager' },
    ]);
    try {
      await sync.request('sync');
      const outcome = await sync.runOnce();
      expect(outcome).toMatchObject({ status: 'done', reconciled: 0, blocked: 1 });
      expect(calls).toEqual([]);
      expect(await state(db)).toEqual([
        { requested: '1', processed: '1', last_result: 'blocked', last_error_code: 'unverified-manager' },
      ]);
    } finally {
      await db.close();
    }
  });

  it('laisse la génération à traiter quand Mailman échoue', async () => {
    const db = new PGlite();
    try {
      await db.exec(`
        CREATE TABLE volunteer_teams(id int PRIMARY KEY, name text, code text, organization_kind text,
          parent_team_id int, "isActive" bool);
        CREATE TABLE volunteers(id int PRIMARY KEY, user_id int);
      `);
      for (const statement of MAILING_LISTS_SCHEMA) await db.exec(statement);
      await db.exec(HEARTBEAT);
      await db.exec(`INSERT INTO volunteer_teams VALUES (11,'Logistique','ORG_LOGISTIQUE','COMMISSION',NULL,true);`);
      await db.exec(`INSERT INTO mailing_lists
        (id, team_id, local_part, policy, audience, manager_team_id, include_managers_in_audience,
         weekly_digest_enabled, enabled)
        VALUES (1, 11, 'alegria-logistique', 'moderated-broadcast', 'team-and-descendants', 11, true, false, true)`);
      await db.exec(`INSERT INTO mailing_list_sync_state (list_id) VALUES (1)`);
      const connection: SyncConnection = {
        query: async (statement: string, parameters: unknown[] = []) =>
          (await db.query(statement, parameters)).rows,
      };
      const sync = createMailingListSync({
        database: {
          query: connection.query,
          transaction: async (run) => {
            await db.exec('BEGIN');
            try {
              const value = await run(connection);
              await db.exec('COMMIT');
              return value;
            } catch (error) {
              await db.exec('ROLLBACK');
              throw error;
            }
          },
        },
        port: {
          preview: async () => ({ create: true, added: 1, removed: 0, updated: 0 }),
          reconcile: async () => {
            throw new Error('Mailman Core request failed');
          },
        },
        readLists: async () => [{ listId: 1, spec: commission, blockedReason: null }],
      });
      await sync.request('sync');
      const outcome = await sync.runOnce();
      expect(outcome).toMatchObject({ status: 'done', reconciled: 0, failed: 1 });
      expect(await state(db)).toEqual([
        { requested: '1', processed: '0', last_result: 'failed', last_error_code: 'echec-mailman' },
      ]);
      expect((await runs(db))[0].status).toBe('failed');
    } finally {
      await db.close();
    }
  });

  it('rejoue tout depuis zéro en mode reconstruction', async () => {
    const { db, sync, calls, emptyInstance } = await fixture([
      { listId: 1, spec: commission, blockedReason: null },
      { listId: 2, spec: transport, blockedReason: null },
    ]);
    try {
      await sync.request('sync');
      await sync.runOnce();
      expect(calls.filter((call) => call.startsWith('reconcile:'))).toHaveLength(2);
      // Instance vide : la reconstruction doit tout reecrire.
      emptyInstance();
      await sync.request('recreate');
      const rebuilt = await sync.runOnce();
      expect(rebuilt).toMatchObject({ status: 'done', mode: 'recreate', reconciled: 2 });
      expect(calls.filter((call) => call.startsWith('reconcile:'))).toHaveLength(4);
      expect(await runs(db)).toEqual([
        { status: 'done', mode: 'sync', lists_total: 2, lists_done: 2 },
        { status: 'done', mode: 'recreate', lists_total: 2, lists_done: 2 },
      ]);
    } finally {
      await db.close();
    }
  });
});
