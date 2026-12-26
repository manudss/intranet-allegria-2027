import { demoEmail } from './demo-email';
import { createHash } from 'node:crypto';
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
export const HEALTH_SEED_LIMIT = 16;

/**
 * Une fiche fictive par index, avec des profils variés pour la page santé : sans signal, traitement,
 * allergie, adaptation, vaccins manquants. Les textes libres se lisent comme de vraies déclarations
 * plausibles (aucune mention « exemple » ou « fictif ») ; les noms restent ceux du seed fictif.
 * Les champs libres restent vides sauf pour le signal choisi.
 */
export function demoHealth(index: number, signerName = ''): StructuredHealth {
  const signed = index % 4 !== 3;
  const profile = index % 5;
  const presence: Record<string, 'YES' | 'NO'> = Object.fromEntries(HEALTH_MODEL_ITEMS.map((item) => [item.id, 'NO']));
  const answers: Record<string, string> = Object.fromEntries(HEALTH_FIELDS.map((key) => [key, '']));
  let foodAllergens: string[] = [];
  if (profile !== 4) answers['vaccinations'] = 'Vaccins à jour selon le carnet de santé, justificatif remis à l’inscription.';
  if (profile === 1) {
    presence['treatment'] = 'YES';
    presence['asthma'] = 'YES';
    answers['treatment'] = 'Ventoline en cas de crise, deux bouffées si besoin, à garder sur lui.';
    answers['asthma'] = 'Crises légères à l’effort, surtout par temps froid.';
  } else if (profile === 2) {
    presence['foodAllergy'] = 'YES';
    foodAllergens = [FOOD_ALLERGENS[index % FOOD_ALLERGENS.length]];
    answers['foodAllergy'] = 'Éviter strictement l’allergène déclaré ; en cas d’ingestion, prévenir l’équipe santé immédiatement.';
  } else if (profile === 3) {
    presence['motor'] = 'YES';
    presence['dys'] = 'YES';
    answers['mobility'] = 'Rythme de marche à adapter, pauses régulières sur les longs trajets.';
    answers['learning'] = 'Consignes écrites à privilégier, reformuler à voix haute si besoin.';
  }
  return {
    ...structuredClone(EMPTY_HEALTH),
    answers,
    presence,
    foodAllergens,
    page: 0,
    revision: 1,
    signature: signed
      ? {
          name: signerName || 'Camille Martin',
          capacity: 'LEGAL',
          at: '2026-11-20T12:00:00Z',
          digest: createHash('sha256').update(`attestation-demo-${index}`).digest('hex'),
        }
      : null,
  } as StructuredHealth;
}

/**
 * Validation santé fictive : quelques dossiers validés, en suivi (avec groupes), avec demande
 * d'informations, et des notes en clair. Rien n'est ajouté si les tables n'existent pas encore.
 */
async function seedHealthReview(dataSource: Pick<DataSource, 'getRepository' | 'query'>, done: { family: string; youth: string; index: number }[]) {
  const actor = demoEmail('sante');
  const groups: { id: number; presetKey: string | null }[] = await dataSource.query('SELECT id,"presetKey" FROM health_follow_groups');
  const group = (k: string) => groups.find((g) => g.presetKey === k)?.id;
  for (const { family, youth, index } of done) {
    const profile = index % 5;
    const step = index % 6;
    if (step === 0 && profile === 0 && index % 4 !== 3)
      await dataSource.query(
        `INSERT INTO health_reviews(family_id,"youthId",status,"statusBy") VALUES($1,$2,'VALIDATED',$3) ON CONFLICT DO NOTHING`,
        [family, youth, actor],
      );
    if (step === 1 && profile !== 0) {
      await dataSource.query(
        `INSERT INTO health_reviews(family_id,"youthId",status,"statusBy","followUpBy") VALUES($1,$2,'FOLLOW_UP',$3,$3) ON CONFLICT DO NOTHING`,
        [family, youth, actor],
      );
      const g = group(profile === 1 ? 'TREATMENT' : profile === 2 ? 'FOOD_ALLERGY' : 'ADAPTATION');
      if (g)
        await dataSource.query(
          `INSERT INTO health_follow_members(family_id,"youthId",group_id,"addedBy") VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
          [family, youth, g, actor],
        );
      await dataSource.query(
        `INSERT INTO health_notes(family_id,"youthId",author,body) VALUES($1,$2,$3,$4)`,
        [family, youth, actor, 'À revoir avec le responsable avant le départ.'],
      );
    }
    if (step === 2) {
      await dataSource.query(
        `INSERT INTO health_reviews(family_id,"youthId",status,"statusBy") VALUES($1,$2,'INFO_REQUESTED',$3) ON CONFLICT DO NOTHING`,
        [family, youth, actor],
      );
      await dataSource.query(
        `INSERT INTO health_info_requests(family_id,"youthId",question,kind,"requestedBy") VALUES($1,$2,$3,'DOCUMENT',$4)`,
        [family, youth, 'EXEMPLE FICTIF : pouvez-vous joindre le justificatif demandé ?', actor],
      );
    }
  }
}

export async function seedFamilyHealth(
  dataSource: Pick<DataSource, 'getRepository' | 'query'>,
  participants: { id: number; firstName: string; lastName: string }[],
  env: NodeJS.ProcessEnv = process.env,
) {
  const key = Buffer.from(env.FAMILY_HEALTH_ENCRYPTION_KEY ?? '', 'base64');
  if (key.length !== 32 || !participants.length) return 0;
  const rows: { id: string; dossier: FamilySpace }[] = await dataSource.query(
    'SELECT id, dossier FROM registration_families ORDER BY email',
  );
  let n = 0;
  const done: { family: string; youth: string; index: number }[] = [];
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
        [row.id, y.id, seal(demoHealth(n, row.dossier.contact?.name ?? ''), key, row.id + ':' + y.id)],
      );
      touched.add(y.id);
      done.push({ family: row.id, youth: y.id, index: n });
      n++;
    }
    if (touched.size)
      await dataSource.query('UPDATE registration_families SET dossier=$2 WHERE id=$1', [
        row.id,
        row.dossier,
      ]);
  }
  await seedHealthReview(dataSource, done).catch((e) => console.log('Validation sante fictive ignoree :', e instanceof Error ? e.message : e));
  return n;
}
