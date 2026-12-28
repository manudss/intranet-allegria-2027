import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Droits du rôle applicatif sur les tables des listes de diffusion.
 *
 * Sur la préprod servie, les migrations tournent avec le rôle de migration et l'API avec un
 * rôle distinct : les tables créées par une migration n'ont donc aucun droit pour l'API, et
 * les listes restaient illisibles jusqu'à un GRANT tapé à la main. Ce GRANT est ici, dans la
 * chaîne de migration, pour qu'une pile recréée de zéro converge sans geste manuel.
 *
 * Le rôle est nommé par ALEGRIA_APP_DB_ROLE ; sans cette variable (base où l'application est
 * propriétaire de ses tables), la migration ne fait rien. Rejouable : un GRANT répété ne
 * change rien.
 */
const TABLES = [
  'mailing_lists',
  'mailing_list_delivery_preferences',
  'mailing_list_sync_state',
  'mailing_list_sync_runs',
  'mailing_list_sync_heartbeat',
];

const ROLE_PATTERN = /^[a-z_][a-z0-9_]{0,62}$/;

export class MailingListGrants1793100000000 implements MigrationInterface {
  name = 'MailingListGrants1793100000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const role = (process.env.ALEGRIA_APP_DB_ROLE ?? '').trim();
    if (!role) return;
    if (!ROLE_PATTERN.test(role)) throw new Error(`Nom de rôle applicatif invalide : ${role}`);

    const known = await queryRunner.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
    if (!known.length) throw new Error(`Rôle applicatif introuvable : ${role}`);

    for (const table of TABLES) {
      const present = await queryRunner.query('SELECT to_regclass($1) AS relation', [
        `public.${table}`,
      ]);
      if (!present[0]?.relation) continue;
      await queryRunner.query(
        `GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.${table} TO "${role}"`,
      );
      // Les identifiants sont servis par des sequences : sans USAGE, un INSERT echoue en 42501
      // alors meme que la table est accordee. On accorde seulement les sequences de cette table.
      const sequences = (await queryRunner.query(
        `SELECT pg_get_serial_sequence($1, a.attname) AS sequence
           FROM pg_attribute a
          WHERE a.attrelid = $1::regclass AND a.attnum > 0 AND NOT a.attisdropped`,
        [`public.${table}`],
      )) as { sequence: string | null }[];
      for (const { sequence } of sequences) {
        if (!sequence) continue;
        await queryRunner.query(`GRANT USAGE, SELECT ON SEQUENCE ${sequence} TO "${role}"`);
      }
    }
  }

  /** Aucune descente ne retire de droits peut-être nécessaires à l'application en service. */
  async down(): Promise<void> {
    await Promise.resolve();
  }
}
