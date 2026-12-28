import { PGlite } from '@electric-sql/pglite';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DataSource, QueryRunner } from 'typeorm';
import { MailingLists1792600000000 } from '../../../database/migrations/1792600000000-MailingLists';
import { MAILING_LISTS_SCHEMA } from '../../../database/mailing-lists.schema';
import { MailingListsService } from './mailing-lists.service';

const ORGANIZATION = `
  CREATE TABLE volunteer_teams(id int PRIMARY KEY, name text NOT NULL, code text NOT NULL,
    organization_kind text, parent_team_id int REFERENCES volunteer_teams(id), "isActive" bool NOT NULL);
  CREATE TABLE users(id int PRIMARY KEY, email text, "isActive" bool NOT NULL);
  CREATE TABLE volunteers(id int PRIMARY KEY, user_id int);
  CREATE TABLE volunteer_team_memberships(id int PRIMARY KEY, volunteer_id int,
    volunteer_team_id int, "startAt" date, "endAt" date);
  INSERT INTO volunteer_teams VALUES
    (10,'COPIL','ORG_COPIL','COPIL',NULL,true),
    (11,'Logistique','ORG_LOGISTIQUE','COMMISSION',10,true),
    (12,'Transport','ORG_LOG_TRANSPORT','SUB_COMMISSION',11,true),
    (13,'Accueil des cars','ACCUEIL_CARS','TEAM',12,true),
    (14,'Sécurité','ORG_LOG_SECURITE','SUB_COMMISSION',11,true),
    (15,'Équipe historique','HISTORIQUE',NULL,NULL,true),
    (17,'Communication','ORG_COMMUNICATION','COMMISSION',10,true);
  INSERT INTO users VALUES
    (101,'responsable@example.test',true),
    (102,'membre@example.test',true),
    (103,'compte-inactif@example.test',false);
  INSERT INTO volunteers VALUES (21,101),(22,102),(23,103);
  INSERT INTO volunteer_team_memberships VALUES
    (31,21,11,NULL,NULL),(32,22,12,NULL,NULL),(34,21,10,NULL,NULL),(35,23,17,NULL,NULL);
`;

async function database() {
  const db = new PGlite();
  await db.exec(ORGANIZATION);
  for (const statement of MAILING_LISTS_SCHEMA) await db.exec(statement);
  await db.exec(`CREATE TABLE IF NOT EXISTS mailing_list_sync_heartbeat (
    singleton boolean PRIMARY KEY DEFAULT true, last_pass_at timestamptz NOT NULL,
    last_status varchar(16) NOT NULL, last_error_code varchar(40))`);
  const query = async (statement: string, parameters: unknown[] = []) =>
    (await db.query(statement, parameters)).rows;
  const dataSource = {
    query,
    transaction: async (run: (manager: { query: typeof query }) => Promise<unknown>) => {
      await db.exec('BEGIN');
      try {
        const value = await run({ query });
        await db.exec('COMMIT');
        return value;
      } catch (error) {
        await db.exec('ROLLBACK');
        throw error;
      }
    },
  } as unknown as DataSource;
  return { db, service: new MailingListsService(dataSource) };
}

const syncState = `INSERT INTO mailing_list_sync_state (list_id)
  SELECT id FROM mailing_lists ON CONFLICT (list_id) DO NOTHING`;

const insert = (teamId: number, localPart: string, policy: string, audience: string) =>
  `INSERT INTO mailing_lists
     (team_id, local_part, policy, audience, manager_team_id, include_managers_in_audience,
      weekly_digest_enabled, enabled)
     VALUES (${teamId}, '${localPart}', '${policy}', '${audience}', ${teamId}, true, false, false)`;

const commissionList = insert(11, 'alegria-logistique', 'moderated-broadcast', 'team-and-descendants');
const securityList = insert(
  14,
  'alegria-logistique-securite',
  'moderated-broadcast',
  'team-and-descendants',
);
const copilList = insert(10, 'alegria-copil', 'copil-broadcast', 'all-volunteers');
const communicationList = insert(
  17,
  'alegria-communication',
  'moderated-broadcast',
  'team-and-descendants',
);

const previousMode = process.env.ALEGRIA_MAILMAN_MODE;
const previousDomain = process.env.ALEGRIA_MAILMAN_LIST_DOMAIN;

beforeEach(() => {
  process.env.ALEGRIA_MAILMAN_MODE = 'lab';
  delete process.env.ALEGRIA_MAILMAN_LIST_DOMAIN;
});

afterEach(() => {
  if (previousMode === undefined) delete process.env.ALEGRIA_MAILMAN_MODE;
  else process.env.ALEGRIA_MAILMAN_MODE = previousMode;
  if (previousDomain === undefined) delete process.env.ALEGRIA_MAILMAN_LIST_DOMAIN;
  else process.env.ALEGRIA_MAILMAN_LIST_DOMAIN = previousDomain;
});

describe('Migration des listes de diffusion', () => {
  it('crée les listes de référence quand l’organigramme existe, sans doublon au second passage', async () => {
    const db = new PGlite();
    try {
      await db.exec(ORGANIZATION);
      const runner = {
        query: async (statement: string, parameters: unknown[] = []) =>
          (await db.query(statement, parameters)).rows,
      } as unknown as QueryRunner;
      await new MailingLists1792600000000().up(runner);
      await new MailingLists1792600000000().up(runner);
      const rows = (
        await db.query<{ local_part: string }>('SELECT local_part FROM mailing_lists ORDER BY 1')
      ).rows;
      expect(rows.map((row) => row.local_part)).toEqual([
        'alegria-communication',
        'alegria-copil',
        'alegria-logistique',
        'alegria-logistique-securite',
        'alegria-logistique-transport',
      ]);
      const state = (
        await db.query<{ n: number }>('SELECT count(*)::int AS n FROM mailing_list_sync_state')
      ).rows;
      expect(state[0].n).toBe(5);
    } finally {
      await db.close();
    }
  });

  it('ne crée aucune liste sur une base sans organigramme', async () => {
    const db = new PGlite();
    try {
      await db.exec(`
        CREATE TABLE volunteer_teams(id int PRIMARY KEY, name text, code text, organization_kind text,
          parent_team_id int, "isActive" bool);
        CREATE TABLE volunteers(id int PRIMARY KEY, user_id int);
      `);
      const runner = {
        query: async (statement: string, parameters: unknown[] = []) =>
          (await db.query(statement, parameters)).rows,
      } as unknown as QueryRunner;
      await new MailingLists1792600000000().up(runner);
      const rows = (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM mailing_lists'))
        .rows;
      expect(rows[0].n).toBe(0);
    } finally {
      await db.close();
    }
  });
});

describe('Vue des listes de diffusion', () => {
  it('résout l’audience hiérarchique et signale chaque blocage', async () => {
    const { db, service } = await database();
    try {
      await db.exec(`${commissionList};${securityList};${copilList};${communicationList};${syncState};`);
      const overview = await service.overview();
      expect(overview.namespace).toMatchObject({
        ready: true,
        mode: 'lab',
        domain: 'lists.alegria.example',
        error: null,
      });
      const [logistique, securite, copil, communication] = overview.lists;
      expect(logistique.address).toBe('alegria-logistique@lists.alegria.example');
      expect(logistique.ready).toBe(true);
      expect(logistique.recipients).toBe(2);
      expect(logistique.managers).toBe(1);
      expect(logistique.blocked).toEqual([]);
      expect(securite.ready).toBe(false);
      expect(securite.blocked).toEqual([{ reason: 'no-managers', count: 1 }]);
      expect(copil.ready).toBe(true);
      expect(copil.recipients).toBe(2);
      expect(copil.excluded).toEqual([{ reason: 'unverified-address', count: 1 }]);
      expect(communication.ready).toBe(false);
      expect(communication.blocked).toEqual([{ reason: 'unverified-manager', count: 1 }]);
      expect(overview.totals).toEqual({ configured: 4, enabled: 0, ready: 2, blocked: 2 });
    } finally {
      await db.close();
    }
  });

  it('n’ouvre pas une liste bloquée et ouvre une liste prête', async () => {
    const { db, service } = await database();
    try {
      await db.exec(`${commissionList};${securityList};${syncState};`);
      await expect(service.setEnabled(2, true)).rejects.toBeInstanceOf(ConflictException);
      expect(await service.setEnabled(1, true)).toEqual({ id: 1, enabled: true });
      const overview = await service.overview();
      expect(overview.lists[0].enabled).toBe(true);
    } finally {
      await db.close();
    }
  });

  it('affiche un espace d’adresses non configuré sans échouer', async () => {
    const { db, service } = await database();
    try {
      process.env.ALEGRIA_MAILMAN_MODE = 'production';
      await db.exec(`${commissionList};${syncState};`);
      const overview = await service.overview();
      expect(overview.namespace.ready).toBe(false);
      expect(overview.namespace.error).toBe('domaine-non-configure');
      expect(overview.lists[0].address).toBeNull();
      expect(overview.lists[0].blocked).toEqual([
        { reason: 'espace-adresses-indisponible', count: 1 },
      ]);
    } finally {
      await db.close();
    }
  });
});

describe('Création et réglage depuis l’intranet', () => {
  it('crée une liste sur une commission avec un alias dérivé du code', async () => {
    const { db, service } = await database();
    try {
      const created = await service.create({ teamId: 11 });
      expect(created).toEqual({ id: 1, localPart: 'alegria-org-logistique' });
      const overview = await service.overview();
      expect(overview.lists[0].policy).toBe('moderated-broadcast');
      expect(overview.lists[0].audience).toBe('team-and-descendants');
      expect(overview.lists[0].ready).toBe(true);
    } finally {
      await db.close();
    }
  });

  it('refuse un nœud non classé, un gestionnaire hors branche et un alias déjà pris', async () => {
    const { db, service } = await database();
    try {
      await expect(service.create({ teamId: 15 })).rejects.toBeInstanceOf(BadRequestException);
      await expect(service.create({ teamId: 11, managerTeamId: 12 })).rejects.toMatchObject({
        response: { errors: ['gestionnaire-hors-branche'] },
      });
      await service.create({ teamId: 11, localPart: 'alegria-logistique' });
      await expect(
        service.create({ teamId: 12, localPart: 'alegria-logistique' }),
      ).rejects.toBeInstanceOf(ConflictException);
    } finally {
      await db.close();
    }
  });

  it('règle une liste existante et refuse un réglage incohérent', async () => {
    const { db, service } = await database();
    try {
      await db.exec(`${commissionList};${syncState};`);
      await service.update(1, { weeklyDigestEnabled: true, includeManagersInAudience: false });
      const overview = await service.overview();
      expect(overview.lists[0].weeklyDigestEnabled).toBe(true);
      expect(overview.lists[0].includeManagersInAudience).toBe(false);
      await expect(service.update(1, { policy: 'team-discussion' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    } finally {
      await db.close();
    }
  });

  it('propose les noeuds classes qui n ont pas encore de liste', async () => {
    const { db, service } = await database();
    try {
      await db.exec(`${commissionList};${syncState};`);
      const overview = await service.overview();
      expect(overview.candidates.map((candidate) => candidate.teamId).sort()).toEqual([
        10, 12, 13, 14, 17,
      ]);
      const transport = overview.candidates.find((candidate) => candidate.teamId === 12);
      expect(transport).toEqual({
        teamId: 12,
        name: 'Transport',
        kind: 'SUB_COMMISSION',
        parentTeamId: 11,
      });
    } finally {
      await db.close();
    }
  });

  it('installe les listes de reference manquantes une seule fois', async () => {
    const { db, service } = await database();
    try {
      expect(await service.ensureReferenceLists()).toEqual({ created: 5 });
      expect(await service.ensureReferenceLists()).toEqual({ created: 0 });
    } finally {
      await db.close();
    }
  });

  it('ne cible que les listes ouvertes et garde la raison du blocage', async () => {
    const { db, service } = await database();
    try {
      await db.exec(`${commissionList};${securityList};${syncState};`);
      await service.setEnabled(1, true);
      const targets = await service.syncTargets();
      expect(targets).toHaveLength(1);
      expect(targets[0]).toMatchObject({ listId: 1, blockedReason: null });
      expect(targets[0].spec?.address).toBe('alegria-logistique@lists.alegria.example');
      expect(targets[0].spec?.recipients).toHaveLength(2);
      // Une liste bloquée et ouverte est ciblée avec sa raison, sans roster.
      await db.query('UPDATE mailing_lists SET enabled = true WHERE id = 2');
      const blocked = (await service.syncTargets()).find((target) => target.listId === 2);
      expect(blocked).toEqual({ listId: 2, spec: null, blockedReason: 'no-managers' });
    } finally {
      await db.close();
    }
  });

  it('refuse une demande de synchronisation tant qu’aucun exécuteur n’est activé', async () => {
    const { db, service } = await database();
    try {
      await db.exec(`${commissionList};${syncState};`);
      await expect(service.requestSync('sync')).rejects.toBeInstanceOf(ConflictException);
      const status = await service.syncStatus();
      expect(status.runs).toEqual([]);
      expect(status.enabled).toBe(false);
      // Aucun battement : une boucle jamais passee doit se voir.
      expect(status.lastPassAt).toBeNull();
      expect(status.stale).toBe(true);
    } finally {
      await db.close();
    }
  });

  it('enregistre une demande quand la synchronisation est activée', async () => {
    const { db, service } = await database();
    const previous = process.env.ALEGRIA_MAILMAN_SYNC_ENABLED;
    process.env.ALEGRIA_MAILMAN_SYNC_ENABLED = 'true';
    try {
      await db.exec(`${commissionList};${syncState};`);
      await service.setEnabled(1, true);
      const requested = await service.requestSync('recreate');
      expect(requested.lists).toBe(1);
      const status = await service.syncStatus();
      const runs = status.runs as { mode: string; status: string; listsTotal: number }[];
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({ mode: 'recreate', status: 'pending', listsTotal: 1 });
      expect(status.enabled).toBe(true);
      expect(status.intervalSeconds).toBe(60);
      const state = (
        await db.query<{ requested: string }>('SELECT requested::text FROM mailing_list_sync_state')
      ).rows;
      expect(state[0].requested).toBe('1');
    } finally {
      if (previous === undefined) delete process.env.ALEGRIA_MAILMAN_SYNC_ENABLED;
      else process.env.ALEGRIA_MAILMAN_SYNC_ENABLED = previous;
      await db.close();
    }
  });

  it('retire seulement une liste fermée et jamais synchronisée', async () => {
    const { db, service } = await database();
    try {
      await db.exec(`${commissionList};${securityList};${syncState};`);
      await service.setEnabled(1, true);
      await expect(service.remove(1)).rejects.toBeInstanceOf(ConflictException);
      await service.setEnabled(1, false);
      await db.query('UPDATE mailing_list_sync_state SET requested = 1 WHERE list_id = 1');
      await expect(service.remove(1)).rejects.toBeInstanceOf(ConflictException);
      expect(await service.remove(2)).toEqual({ deleted: true });
    } finally {
      await db.close();
    }
  });
});
