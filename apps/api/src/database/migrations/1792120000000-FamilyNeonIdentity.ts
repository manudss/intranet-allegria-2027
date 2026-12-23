import { MigrationInterface, QueryRunner } from 'typeorm';

export class FamilyNeonIdentity1792120000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE registration_families
      ADD COLUMN family_auth_instance text,
      ADD COLUMN family_auth_subject varchar(128),
      ADD COLUMN family_auth_disabled boolean NOT NULL DEFAULT false,
      ADD CONSTRAINT registration_family_auth_pair CHECK ((family_auth_instance IS NULL) = (family_auth_subject IS NULL)),
      ADD CONSTRAINT registration_family_auth_subject_unique UNIQUE(family_auth_instance,family_auth_subject)`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE registration_families
      DROP CONSTRAINT registration_family_auth_subject_unique,
      DROP CONSTRAINT registration_family_auth_pair,
      DROP COLUMN family_auth_disabled,
      DROP COLUMN family_auth_subject,
      DROP COLUMN family_auth_instance`);
  }
}
