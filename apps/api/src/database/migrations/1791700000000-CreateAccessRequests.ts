import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Demandes d'accès : une personne demande un droit (module + niveau) depuis la page « Accès refusé »,
 * un administrateur l'accorde (exception individuelle sans date de fin, ou rôle qui contient le droit)
 * ou la refuse. Additive : une seule nouvelle table, aucune donnée existante touchée. Pas d'e-mail.
 */
export class CreateAccessRequests1791700000000 implements MigrationInterface {
  name = 'CreateAccessRequests1791700000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE IF NOT EXISTS "access_requests" (
      "id" SERIAL NOT NULL,
      "user_id" integer NOT NULL,
      "module" character varying(60) NOT NULL,
      "level" character varying(10) NOT NULL DEFAULT 'VIEW',
      "page_path" character varying(200),
      "reason" text,
      "status" character varying(12) NOT NULL DEFAULT 'PENDING',
      "decision" character varying(12),
      "decision_role" character varying(80),
      "decision_note" text,
      "decided_by" integer,
      "decided_at" TIMESTAMP WITH TIME ZONE,
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_access_requests_id" PRIMARY KEY ("id"),
      CONSTRAINT "FK_access_requests_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE,
      CONSTRAINT "CHK_access_requests_level" CHECK ("level" IN ('VIEW', 'EDIT', 'MANAGE')),
      CONSTRAINT "CHK_access_requests_status" CHECK ("status" IN ('PENDING', 'APPROVED', 'REFUSED'))
    )`);
    await q.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_access_requests_pending" ON "access_requests" ("user_id", "module") WHERE "status" = 'PENDING'`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "access_requests"`);
  }
}
