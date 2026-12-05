import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Refonte de la page santé : validation santé séparée de l'inscription, groupes de suivi
 * (types prédéfinis et groupes libres), notes de l'équipe santé et demandes d'informations.
 * Les notes sont en clair : elles servent à échanger entre responsables, comme celles des
 * inscriptions et des délégations. Le journal réutilise registration_audit (ajout seul).
 */
export class HealthReview1791800000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `CREATE TABLE IF NOT EXISTS health_reviews (family_id uuid NOT NULL REFERENCES registration_families(id) ON DELETE CASCADE, "youthId" uuid NOT NULL, status varchar(20) NOT NULL DEFAULT 'TO_REVIEW', "statusBy" varchar(254), "statusAt" timestamptz NOT NULL DEFAULT now(), "followUpBy" varchar(254), assignee varchar(254), PRIMARY KEY(family_id,"youthId"))`,
    );
    await q.query(
      `CREATE TABLE IF NOT EXISTS health_follow_groups (id serial PRIMARY KEY, "presetKey" varchar(30) UNIQUE, name varchar(60) NOT NULL UNIQUE, "createdBy" varchar(254), "createdAt" timestamptz NOT NULL DEFAULT now())`,
    );
    await q.query(
      `INSERT INTO health_follow_groups("presetKey",name) VALUES ('TREATMENT','Traitement à gérer'),('FOOD_ALLERGY','Allergie alimentaire'),('ADAPTATION','Adaptation à prévoir'),('VIGILANCE','Vigilance') ON CONFLICT DO NOTHING`,
    );
    await q.query(
      `CREATE TABLE IF NOT EXISTS health_follow_members (family_id uuid NOT NULL REFERENCES registration_families(id) ON DELETE CASCADE, "youthId" uuid NOT NULL, group_id integer NOT NULL REFERENCES health_follow_groups(id) ON DELETE CASCADE, "addedBy" varchar(254) NOT NULL, "addedAt" timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(family_id,"youthId",group_id))`,
    );
    await q.query(
      `CREATE TABLE IF NOT EXISTS health_notes (id serial PRIMARY KEY, family_id uuid NOT NULL REFERENCES registration_families(id) ON DELETE CASCADE, "youthId" uuid NOT NULL, author varchar(254) NOT NULL, body text NOT NULL, "createdAt" timestamptz NOT NULL DEFAULT now())`,
    );
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_health_notes_youth" ON health_notes(family_id,"youthId","createdAt")`);
    await q.query(
      `CREATE TABLE IF NOT EXISTS health_info_requests (id serial PRIMARY KEY, family_id uuid NOT NULL REFERENCES registration_families(id) ON DELETE CASCADE, "youthId" uuid NOT NULL, question varchar(1000) NOT NULL, kind varchar(30) NOT NULL DEFAULT 'DETAIL', "requestedBy" varchar(254) NOT NULL, "requestedAt" timestamptz NOT NULL DEFAULT now(), answer varchar(3000), "answeredAt" timestamptz)`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TABLE IF EXISTS health_info_requests, health_notes, health_follow_members, health_follow_groups, health_reviews');
  }
}
