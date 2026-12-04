import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Retire le lien stocké entre une équipe de rassemblement et une délégation
 * (teams.group_id) : les équipes ne sont rattachées à aucune délégation, les
 * participants sont volontairement dispersés dans toutes les équipes (règle
 * validée par Emmanuel, décembre 2026). L'accès aux équipes est décidé par la
 * matrice de droits seule ; les listes de participants restent filtrées par
 * délégation pour les comptes à portée « groupes ».
 */
export class RemoveTeamDelegationLink1791700000000 implements MigrationInterface {
  public async up(q: QueryRunner): Promise<void> {
    // Les deux noms existent selon la chaîne d'initialisation (InitSchema / InitAllegriaIntranet).
    await q.query(`ALTER TABLE "teams" DROP CONSTRAINT IF EXISTS "FK_teams_group"`);
    await q.query(`ALTER TABLE "teams" DROP CONSTRAINT IF EXISTS "FK_dac3c13839536151455938e66b7"`);
    await q.query(`ALTER TABLE "teams" DROP COLUMN IF EXISTS "group_id"`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "teams" ADD COLUMN IF NOT EXISTS "group_id" integer`);
    await q.query(
      `ALTER TABLE "teams" ADD CONSTRAINT "FK_teams_group" FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }
}
