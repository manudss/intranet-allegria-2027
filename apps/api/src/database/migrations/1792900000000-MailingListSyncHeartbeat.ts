import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Battement de la boucle de synchronisation : une seule ligne, mise à jour à chaque passage.
 * Elle rend visible une boucle arrêtée, ce qu'aucun compteur par liste ne permet.
 */
export class MailingListSyncHeartbeat1792900000000 implements MigrationInterface {
  name = 'MailingListSyncHeartbeat1792900000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS public.mailing_list_sync_heartbeat (
      singleton boolean PRIMARY KEY DEFAULT true,
      last_pass_at timestamptz NOT NULL,
      last_status varchar(16) NOT NULL,
      last_error_code varchar(40),
      CONSTRAINT "CHK_mailing_list_sync_heartbeat_singleton" CHECK (singleton),
      CONSTRAINT "CHK_mailing_list_sync_heartbeat_status" CHECK (
        last_status IN ('ok', 'idle', 'failed'))
    )`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS public.mailing_list_sync_heartbeat');
  }
}
