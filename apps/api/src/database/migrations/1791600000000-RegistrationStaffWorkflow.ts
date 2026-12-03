import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Traitement des inscriptions par plusieurs personnes : journal enrichi (statut avant et après,
 * motif), assignation d'un dossier à un membre du staff et indicateur « ouvert par ».
 * Le journal est en ajout seul : toute modification d'une ligne existante est refusée.
 * Aucune donnée de santé n'est stockée dans ces tables.
 */
export class RegistrationStaffWorkflow1791600000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE registration_audit ADD COLUMN IF NOT EXISTS "fromState" varchar(20)`);
    await q.query(`ALTER TABLE registration_audit ADD COLUMN IF NOT EXISTS "toState" varchar(20)`);
    await q.query(
      `ALTER TABLE registration_audit ADD COLUMN IF NOT EXISTS detail varchar(500) NOT NULL DEFAULT ''`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_registration_audit_youth" ON registration_audit(family_id,"youthId","createdAt")`,
    );
    await q.query(
      `CREATE OR REPLACE FUNCTION registration_audit_append_only() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'Le journal des inscriptions est en lecture seule'; END; $$ LANGUAGE plpgsql`,
    );
    await q.query(`DROP TRIGGER IF EXISTS registration_audit_no_update ON registration_audit`);
    await q.query(
      `CREATE TRIGGER registration_audit_no_update BEFORE UPDATE ON registration_audit FOR EACH ROW EXECUTE FUNCTION registration_audit_append_only()`,
    );
    await q.query(
      `CREATE TABLE IF NOT EXISTS registration_assignments (family_id uuid NOT NULL REFERENCES registration_families(id) ON DELETE CASCADE, "youthId" uuid NOT NULL, assignee varchar(254) NOT NULL, "assignedBy" varchar(254) NOT NULL, "assignedAt" timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(family_id,"youthId"))`,
    );
    await q.query(
      `CREATE TABLE IF NOT EXISTS registration_presence (family_id uuid NOT NULL REFERENCES registration_families(id) ON DELETE CASCADE, "youthId" uuid NOT NULL, actor varchar(254) NOT NULL, "seenAt" timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(family_id,"youthId",actor))`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TABLE IF EXISTS registration_presence, registration_assignments');
    await q.query('DROP TRIGGER IF EXISTS registration_audit_no_update ON registration_audit');
    await q.query('DROP FUNCTION IF EXISTS registration_audit_append_only()');
    await q.query('DROP INDEX IF EXISTS "IDX_registration_audit_youth"');
    await q.query('ALTER TABLE registration_audit DROP COLUMN IF EXISTS detail, DROP COLUMN IF EXISTS "toState", DROP COLUMN IF EXISTS "fromState"');
  }
}
