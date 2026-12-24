import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddVolunteerOrganization1792100000000 implements MigrationInterface {
  name = 'AddVolunteerOrganization1792100000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE volunteer_teams
      ADD COLUMN organization_kind varchar(20),
      ADD COLUMN parent_team_id integer,
      ADD CONSTRAINT "FK_volunteer_teams_parent" FOREIGN KEY (parent_team_id)
        REFERENCES volunteer_teams(id) ON DELETE RESTRICT,
      ADD CONSTRAINT "CHK_volunteer_teams_organization" CHECK (
        (organization_kind IS NULL AND parent_team_id IS NULL) OR
        (organization_kind = 'COPIL' AND parent_team_id IS NULL) OR
        (organization_kind IN ('COMMISSION', 'SUB_COMMISSION', 'TEAM')
          AND organization_kind IS NOT NULL AND parent_team_id IS NOT NULL AND parent_team_id <> id)
      )`);
    await queryRunner.query(
      'CREATE INDEX "IDX_volunteer_teams_parent" ON volunteer_teams(parent_team_id)',
    );
    await queryRunner.query(`CREATE UNIQUE INDEX "UQ_volunteer_teams_single_copil"
      ON volunteer_teams(organization_kind) WHERE organization_kind = 'COPIL'`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const structure = await queryRunner.query(
      'SELECT 1 FROM volunteer_teams WHERE organization_kind IS NOT NULL LIMIT 1',
    );
    if (structure.length) {
      throw new Error(
        "L'organigramme contient des données; exporter la structure avant de retirer le schéma",
      );
    }
    await queryRunner.query('DROP INDEX "UQ_volunteer_teams_single_copil"');
    await queryRunner.query('DROP INDEX "IDX_volunteer_teams_parent"');
    await queryRunner.query(`ALTER TABLE volunteer_teams
      DROP CONSTRAINT "CHK_volunteer_teams_organization",
      DROP CONSTRAINT "FK_volunteer_teams_parent",
      DROP COLUMN parent_team_id,
      DROP COLUMN organization_kind`);
  }
}
