import type { MigrationInterface, QueryRunner } from 'typeorm';
import { REFERENCE_MAILING_LISTS } from '../mailing-lists-reference.data';
import { MAILING_LISTS_SCHEMA } from '../mailing-lists.schema';

/**
 * Listes de diffusion : configuration, préférences de livraison et état de synchronisation.
 *
 * Tout est additif et idempotent. Les listes de référence (une par commission et par
 * sous-commission, plus le COPIL) sont insérées seulement si le nœud d'organigramme
 * correspondant existe déjà et si l'alias est libre : sur une base sans organigramme,
 * la migration ne crée aucune liste, et l'action « compléter le référentiel » de
 * l'intranet les installera plus tard sans doublon.
 */
export class MailingLists1792600000000 implements MigrationInterface {
  name = 'MailingLists1792600000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    for (const statement of MAILING_LISTS_SCHEMA) await queryRunner.query(statement);
    await this.insertReferenceLists(queryRunner);
    await queryRunner.query(
      `INSERT INTO public.mailing_list_sync_state (list_id)
       SELECT l.id FROM public.mailing_lists l
       ON CONFLICT (list_id) DO NOTHING`,
    );
  }

  /** Aucune descente ne supprime une configuration peut-être en service. */
  async down(queryRunner: QueryRunner): Promise<void> {
    const existing = await queryRunner.query('SELECT 1 FROM public.mailing_lists LIMIT 1');
    if (existing.length) {
      throw new Error(
        'Des listes de diffusion sont configurées; exporter la configuration avant de retirer le schéma',
      );
    }
    await queryRunner.query('DROP TABLE IF EXISTS public.mailing_list_sync_runs');
    await queryRunner.query('DROP TABLE IF EXISTS public.mailing_list_sync_state');
    await queryRunner.query('DROP TABLE IF EXISTS public.mailing_list_delivery_preferences');
    await queryRunner.query('DROP TABLE IF EXISTS public.mailing_lists');
  }

  private async insertReferenceLists(queryRunner: QueryRunner): Promise<void> {
    for (const list of REFERENCE_MAILING_LISTS) {
      // Le nœud et son gestionnaire doivent exister tous les deux : sinon rien n'est créé.
      await queryRunner.query(
        `INSERT INTO public.mailing_lists
           (team_id, local_part, policy, audience, manager_team_id,
            include_managers_in_audience, weekly_digest_enabled, enabled)
         SELECT t.id, $1::varchar, $2::varchar, $3::varchar, m.id, true, false, false
           FROM public.volunteer_teams t
           JOIN public.volunteer_teams m ON m.code = $4::varchar
          WHERE t.code = $5::varchar
            AND NOT EXISTS (SELECT 1 FROM public.mailing_lists l WHERE l.local_part = $1::varchar)`,
        [list.localPart, list.policy, list.audience, list.managerTeamCode, list.teamCode],
      );
    }
  }
}
