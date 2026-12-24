import { MigrationInterface, QueryRunner } from 'typeorm';

export class TeamToolAccess1792130000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE team_tool_access (
      user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tool varchar(16) NOT NULL CHECK (tool IN ('nextcloud','jitsi','mailpit')),
      PRIMARY KEY(user_id,tool)
    )`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TABLE team_tool_access');
  }
}
