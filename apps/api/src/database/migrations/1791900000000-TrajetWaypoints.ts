import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Points de passage d'un trajet calé sur les rues : la géométrie suit les rues entre ces points,
 * qui restent les seuls éditables (déplacement, suppression). Additive, nulle partout au départ.
 */
export class TrajetWaypoints1791900000000 implements MigrationInterface {
  name = 'TrajetWaypoints1791900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "trajets" ADD COLUMN "waypoints" jsonb`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "trajets" DROP COLUMN "waypoints"`);
  }
}
