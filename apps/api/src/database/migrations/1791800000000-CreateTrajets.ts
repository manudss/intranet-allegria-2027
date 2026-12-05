import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Trajets à pied entre deux lieux du référentiel : tracé GeoJSON, étapes, points de vigilance, postes de bénévoles,
 * allure et marge, durée calculée. Un créneau du programme peut pointer vers un trajet
 * (colonne facultative, nulle partout au départ). Additive, rien d'existant n'est modifié.
 * Les droits réutilisent le module AGENDA : aucune règle de la matrice n'est ajoutée ni élargie.
 */
export class CreateTrajets1791800000000 implements MigrationInterface {
  name = 'CreateTrajets1791800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TYPE "public"."trajet_status_enum" AS ENUM('DRAFT','TO_SCOUT','VALIDATED')`);
    await queryRunner.query(`CREATE TABLE "trajets" (
      "id" SERIAL NOT NULL,
      "name" character varying(150) NOT NULL,
      "from_place_id" integer NOT NULL,
      "to_place_id" integer NOT NULL,
      "status" "public"."trajet_status_enum" NOT NULL DEFAULT 'DRAFT',
      "geometry" jsonb,
      "steps" jsonb NOT NULL DEFAULT '[]',
      "vigilances" jsonb NOT NULL DEFAULT '[]',
      "posts" jsonb NOT NULL DEFAULT '[]',
      "walk_speed_kmh" numeric(3,1) NOT NULL DEFAULT 3,
      "margin_minutes" integer NOT NULL DEFAULT 10,
      "distance_m" integer,
      "walk_minutes" integer,
      "duration_minutes" integer,
      "notes" text,
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_trajets" PRIMARY KEY ("id"),
      CONSTRAINT "FK_trajets_from_place" FOREIGN KEY ("from_place_id") REFERENCES "places"("id") ON DELETE RESTRICT,
      CONSTRAINT "FK_trajets_to_place" FOREIGN KEY ("to_place_id") REFERENCES "places"("id") ON DELETE RESTRICT,
      CONSTRAINT "CHK_trajets_speed" CHECK ("walk_speed_kmh" > 0 AND "walk_speed_kmh" <= 10),
      CONSTRAINT "CHK_trajets_margin" CHECK ("margin_minutes" >= 0 AND "margin_minutes" <= 120)
    )`);
    await queryRunner.query(`CREATE INDEX "IDX_trajets_places" ON "trajets" ("from_place_id", "to_place_id")`);
    await queryRunner.query(`ALTER TABLE "program_sequences" ADD COLUMN "trajet_id" integer`);
    await queryRunner.query(
      `ALTER TABLE "program_sequences" ADD CONSTRAINT "FK_program_sequences_trajet" FOREIGN KEY ("trajet_id") REFERENCES "trajets"("id") ON DELETE SET NULL`,
    );
    await queryRunner.query(`CREATE INDEX "IDX_program_sequences_trajet" ON "program_sequences" ("trajet_id")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."IDX_program_sequences_trajet"`);
    await queryRunner.query(`ALTER TABLE "program_sequences" DROP CONSTRAINT "FK_program_sequences_trajet"`);
    await queryRunner.query(`ALTER TABLE "program_sequences" DROP COLUMN "trajet_id"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_trajets_places"`);
    await queryRunner.query(`DROP TABLE "trajets"`);
    await queryRunner.query(`DROP TYPE "public"."trajet_status_enum"`);
  }
}
