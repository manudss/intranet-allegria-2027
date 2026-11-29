import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Arrêts de car rattachables à un lieu du référentiel (et à une salle de ce lieu). Additif :
 * deux colonnes nullables, aucune donnée existante modifiée ; le texte libre des arrêts reste tel quel.
 * Suit CreatePlaces (1791500000000) dont elle utilise les tables places et place_rooms.
 */
export class CarStopPlaces1791510000000 implements MigrationInterface {
  name = 'CarStopPlaces1791510000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "gathering_car_stops" ADD COLUMN IF NOT EXISTS "place_id" integer`);
    await queryRunner.query(`ALTER TABLE "gathering_car_stops" ADD COLUMN IF NOT EXISTS "room_id" integer`);
    await queryRunner.query(
      `ALTER TABLE "gathering_car_stops" ADD CONSTRAINT "FK_gathering_car_stops_place" FOREIGN KEY ("place_id") REFERENCES "places"("id") ON DELETE SET NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "gathering_car_stops" ADD CONSTRAINT "FK_gathering_car_stops_room_in_place" FOREIGN KEY ("room_id", "place_id") REFERENCES "place_rooms"("id", "place_id") MATCH SIMPLE`,
    );
    await queryRunner.query(`CREATE INDEX "IDX_gathering_car_stops_place" ON "gathering_car_stops" ("place_id")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_gathering_car_stops_place"`);
    await queryRunner.query(`ALTER TABLE "gathering_car_stops" DROP CONSTRAINT IF EXISTS "FK_gathering_car_stops_room_in_place"`);
    await queryRunner.query(`ALTER TABLE "gathering_car_stops" DROP CONSTRAINT IF EXISTS "FK_gathering_car_stops_place"`);
    await queryRunner.query(`ALTER TABLE "gathering_car_stops" DROP COLUMN IF EXISTS "room_id"`);
    await queryRunner.query(`ALTER TABLE "gathering_car_stops" DROP COLUMN IF EXISTS "place_id"`);
  }
}
