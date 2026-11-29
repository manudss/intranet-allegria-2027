import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Arrêts de car : lien facultatif vers un lieu (et une salle) du référentiel. Additive : le libellé texte
 * reste, les arrêts existants gardent un lien nul (aucun rapprochement automatique). La salle doit appartenir
 * au lieu (clé composée, comme les autres objets). Idempotent.
 */
export class CarStopsPlace1791600000000 implements MigrationInterface {
  name = 'CarStopsPlace1791600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "gathering_car_stops" ADD COLUMN IF NOT EXISTS "place_id" integer`);
    await queryRunner.query(`ALTER TABLE "gathering_car_stops" ADD COLUMN IF NOT EXISTS "room_id" integer`);
    await queryRunner.query(`DO $$ BEGIN
      ALTER TABLE "gathering_car_stops" ADD CONSTRAINT "FK_gathering_car_stops_place" FOREIGN KEY ("place_id") REFERENCES "places"("id") ON DELETE SET NULL;
    EXCEPTION WHEN duplicate_object THEN NULL; END $$`);
    await queryRunner.query(`DO $$ BEGIN
      ALTER TABLE "gathering_car_stops" ADD CONSTRAINT "FK_gathering_car_stops_room_in_place" FOREIGN KEY ("room_id", "place_id") REFERENCES "place_rooms"("id", "place_id") MATCH SIMPLE;
    EXCEPTION WHEN duplicate_object THEN NULL; END $$`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_gathering_car_stops_place" ON "gathering_car_stops" ("place_id")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_gathering_car_stops_place"`);
    await queryRunner.query(`ALTER TABLE "gathering_car_stops" DROP CONSTRAINT IF EXISTS "FK_gathering_car_stops_room_in_place"`);
    await queryRunner.query(`ALTER TABLE "gathering_car_stops" DROP CONSTRAINT IF EXISTS "FK_gathering_car_stops_place"`);
    await queryRunner.query(`ALTER TABLE "gathering_car_stops" DROP COLUMN IF EXISTS "room_id"`);
    await queryRunner.query(`ALTER TABLE "gathering_car_stops" DROP COLUMN IF EXISTS "place_id"`);
  }
}
