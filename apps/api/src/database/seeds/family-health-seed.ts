import { EMPTY_HEALTH, FOOD_ALLERGENS, HEALTH_FIELDS, HEALTH_MODEL_ITEMS } from '@mej-allegria/shared';
import type { FamilySpace, StructuredHealth } from '@mej-allegria/shared';
import type { DataSource } from 'typeorm';
import { seal } from '../../app/core/family-registration/registration-health.service';

/**
 * Dossiers sanitaires 100 % fictifs pour la page « Dossiers sanitaires » (équipe santé).
 * Chiffrés avec la clé jetable de l'environnement (FAMILY_HEALTH_ENCRYPTION_KEY) : sans clé valide
 * le seed ne crée rien, il ne contient aucun secret. Les dossiers sont rattachés à des participants
 * fictifs du seed pour que le périmètre de l'équipe santé s'applique.
 */
const SAMPLES = [
  'EXEMPLE FICTIF : aucune particularité, réponse de démonstration.',
  'EXEMPLE FICTIF : asthme léger, inhalateur fictif dans le sac.',
  'EXEMPLE FICTIF : allergie fictive aux pollens, antihistaminique de démonstration.',
  'EXEMPLE FICTIF : régime sans porc, information de démonstration.',
];
export const HEALTH_SEED_LIMIT = 16;

export function demoHealth(index: number): StructuredHealth {
  const signed = index % 4 !== 3;
  return {
    ...structuredClone(EMPTY_HEALTH),
    answers: Object.fromEntries(
      HEALTH_FIELDS.map((key, i) => [key, SAMPLES[(index + i) % SAMPLES.length]]),
    ),
    presence: Object.fromEntries(
      HEALTH_MODEL_ITEMS.map((item, i) => [item.id, (i + index) % 3 === 0 ? 'YES' : 'NO']),
    ),
    foodAllergens: index % 2 ? [FOOD_ALLERGENS[index % FOOD_ALLERGENS.length]] : [],
    page: 0,
    revision: 1,
    signature: signed
      ? {
          name: 'Parent FICTIF',
          capacity: 'LEGAL',
          at: '2026-11-20T12:00:00Z',
          digest: 'DEMONSTRATION-NON-REELLE',
        }
      : null,
  } as StructuredHealth;
}

export async function seedFamilyHealth(
  dataSource: DataSource,
  participants: { id: number; firstName: string; lastName: string }[],
  env: NodeJS.ProcessEnv = process.env,
) {
  const key = Buffer.from(env.FAMILY_HEALTH_ENCRYPTION_KEY ?? '', 'base64');
  if (key.length !== 32 || !participants.length) return 0;
  const rows: { id: string; dossier: FamilySpace }[] = await dataSource.query(
    'SELECT id, dossier FROM registration_families ORDER BY email',
  );
  let n = 0;
  for (const row of rows) {
    const touched = new Set<string>();
    for (const y of row.dossier.youths) {
      if (y.state === 'DRAFT' || n >= HEALTH_SEED_LIMIT || n >= participants.length) continue;
      const p = participants[n];
      y.participantId = p.id;
      y.identity = { ...y.identity, firstName: p.firstName, lastName: p.lastName };
      if (y.administrativeAtSubmission)
        y.administrativeAtSubmission = {
          ...y.administrativeAtSubmission,
          identity: y.identity,
          participantId: p.id,
        };
      await dataSource.query(
        `INSERT INTO registration_health_submissions(family_id,"youthId",envelope) VALUES($1,$2,$3)
         ON CONFLICT(family_id,"youthId") DO UPDATE SET envelope=excluded.envelope`,
        [row.id, y.id, seal(demoHealth(n), key, row.id + ':' + y.id)],
      );
      touched.add(y.id);
      n++;
    }
    if (touched.size)
      await dataSource.query('UPDATE registration_families SET dossier=$2 WHERE id=$1', [
        row.id,
        row.dossier,
      ]);
  }
  return n;
}
