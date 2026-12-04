import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Retire le lien équipe de rassemblement -> délégation (teams.group_id).
 * Les participants sont répartis dans toutes les équipes : une équipe n'a pas de délégation.
 * Le rattachement des participants à leur délégation (participants.group_id) est conservé.
 */
export class DropTeamGroupLink1791700000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "teams" DROP CONSTRAINT IF EXISTS "FK_teams_group"`);
    await queryRunner.query(
      `ALTER TABLE "teams" DROP CONSTRAINT IF EXISTS "FK_dac3c13839536151455938e66b7"`,
    );
    await queryRunner.query(`ALTER TABLE "teams" DROP COLUMN IF EXISTS "group_id"`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "teams" ADD COLUMN IF NOT EXISTS "group_id" integer`);
    await queryRunner.query(
      `ALTER TABLE "teams" ADD CONSTRAINT "FK_teams_group" FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }
}
