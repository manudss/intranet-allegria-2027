import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Journal de traçabilité RGPD (toutes modifications + accès aux données sensibles) et ses
 * alertes automatiques. Additive, rien d'existant n'est modifié. Les droits réutilisent le
 * module AUDIT : aucune règle de la matrice n'est ajoutée ni élargie. Minimisation : la table
 * ne stocke que des métadonnées (qui, quand, action, catégorie, élément), jamais le contenu
 * des données. Les liens vers l'utilisateur et vers l'événement sautent sans bloquer la
 * suppression (ON DELETE SET NULL) : compte supprimé ou journal purgé, les lignes restent.
 */
export class CreateRgpdAudit1792000000000 implements MigrationInterface {
  name = 'CreateRgpdAudit1792000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."rgpd_audit_action_enum" AS ENUM('CREATE','UPDATE','DELETE','VIEW','EXPORT')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."rgpd_data_category_enum" AS ENUM('PARTICIPANTS','SANTE','BENEVOLES','FAMILLES_ACCUEIL','AUTRE')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."rgpd_alert_severity_enum" AS ENUM('WARNING','CRITICAL')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."rgpd_alert_status_enum" AS ENUM('OPEN','RESOLVED','FALSE_POSITIVE')`,
    );
    await queryRunner.query(`CREATE TABLE "rgpd_audit_events" (
      "id" SERIAL NOT NULL,
      "user_id" integer,
      "action" "public"."rgpd_audit_action_enum" NOT NULL,
      "category" "public"."rgpd_data_category_enum" NOT NULL,
      "entityType" character varying(100) NOT NULL,
      "entityId" integer,
      "detail" character varying(300),
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_rgpd_audit_events" PRIMARY KEY ("id"),
      CONSTRAINT "FK_rgpd_audit_events_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL
    )`);
    await queryRunner.query(
      `CREATE INDEX "IDX_rgpd_audit_events_createdAt" ON "rgpd_audit_events" ("createdAt")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_rgpd_audit_events_user" ON "rgpd_audit_events" ("user_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_rgpd_audit_events_category" ON "rgpd_audit_events" ("category")`,
    );
    await queryRunner.query(`CREATE TABLE "rgpd_alerts" (
      "id" SERIAL NOT NULL,
      "rule" character varying(50) NOT NULL,
      "severity" "public"."rgpd_alert_severity_enum" NOT NULL,
      "status" "public"."rgpd_alert_status_enum" NOT NULL DEFAULT 'OPEN',
      "message" character varying(300) NOT NULL,
      "user_id" integer,
      "event_id" integer,
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_rgpd_alerts" PRIMARY KEY ("id"),
      CONSTRAINT "FK_rgpd_alerts_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL,
      CONSTRAINT "FK_rgpd_alerts_event" FOREIGN KEY ("event_id") REFERENCES "rgpd_audit_events"("id") ON DELETE SET NULL
    )`);
    await queryRunner.query(
      `CREATE INDEX "IDX_rgpd_alerts_status" ON "rgpd_alerts" ("status")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."IDX_rgpd_alerts_status"`);
    await queryRunner.query(`DROP TABLE "rgpd_alerts"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_rgpd_audit_events_category"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_rgpd_audit_events_user"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_rgpd_audit_events_createdAt"`);
    await queryRunner.query(`DROP TABLE "rgpd_audit_events"`);
    await queryRunner.query(`DROP TYPE "public"."rgpd_alert_status_enum"`);
    await queryRunner.query(`DROP TYPE "public"."rgpd_alert_severity_enum"`);
    await queryRunner.query(`DROP TYPE "public"."rgpd_data_category_enum"`);
    await queryRunner.query(`DROP TYPE "public"."rgpd_audit_action_enum"`);
  }
}
