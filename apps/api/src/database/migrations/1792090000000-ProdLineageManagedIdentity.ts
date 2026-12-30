import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Rétablit la lignée de production sur une base neuve, avant NeonManagedIdentity.
 *
 * En production, l'identité managée est posée par ProdManagedIdentity1792200000000 :
 * `users.neon_auth_id` et `users.neon_auth_issuer`, avec la contrainte d'appariement.
 * Or NeonManagedIdentity1792100000000 passe AVANT elle et, sur une base neuve, ne
 * trouve pas `neon_auth_issuer` : elle bascule alors sur le chemin « prévisualisation
 * jetable », qui exige une connexion Neon. C'est ce qui faisait échouer, de façon
 * déterministe, la répétition isolée du harnais `vps-production.yml` (base PostgreSQL
 * vide + migrations de la dernière publication prod) depuis l'alignement de prod sur
 * l'arbre de main, et donc toute publication.
 *
 * Cette migration reproduit la paire de colonnes de la lignée prod quand aucune des
 * deux n'existe (base neuve, répétition, installation de zéro). Elle ne touche à rien
 * quand la paire est déjà là (production, préproduction) ni quand une seule colonne
 * existe (lignée prévisualisation, que les migrations existantes complètent), et elle
 * est neutre sur une base de prévisualisation jetable, qui garde son chemin dédié.
 */
export class ProdLineageManagedIdentity1792090000000 implements MigrationInterface {
  name = 'ProdLineageManagedIdentity1792090000000';

  async up(q: QueryRunner): Promise<void> {
    const disposablePreview = process.env.PREVIEW_DEPLOYMENT === 'true'
      || process.env.NEON_AUTH_SEED_TARGET === 'disposable-preview'
      || process.env.NEON_AUTH_SEED_TARGET === 'ci-fixture';
    if (disposablePreview) return;
    const columns: { column_name: string }[] = await q.query(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'users'`,
    );
    const present = new Set(columns.map((column) => column.column_name));
    // Paire déjà posée (prod), ou lignée de prévisualisation : les migrations
    // existantes s'en occupent, cette migration ne s'en mêle pas.
    if (present.has('neon_auth_id') || present.has('neon_auth_issuer')) return;
    await q.query(`ALTER TABLE public.users
      ADD COLUMN neon_auth_id varchar(128),
      ADD COLUMN neon_auth_issuer text,
      ADD CONSTRAINT "CHK_users_managed_identity_pair" CHECK (
        (neon_auth_id IS NULL AND neon_auth_issuer IS NULL) OR
        (neon_auth_id IS NOT NULL AND neon_auth_issuer IS NOT NULL AND
          length(btrim(neon_auth_id)) > 0 AND length(btrim(neon_auth_issuer)) > 0)
      ),
      ADD CONSTRAINT "UQ_users_managed_identity" UNIQUE (neon_auth_issuer, neon_auth_id)`);
  }

  async down(): Promise<void> {
    throw new Error('La lignée de production conserve ces colonnes ; aucun retour arrière.');
  }
}
