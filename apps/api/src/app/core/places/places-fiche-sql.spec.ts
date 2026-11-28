import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Régression trouvée en exécutant l'API sur un vrai PostgreSQL : la fiche d'un lieu (relation « créneaux de mission »)
 * faisait un SQL brut sur "missionId" alors que la colonne réelle est "mission_id" (le nom de colonne n'est pas camelCase
 * partout dans ce schéma). Le SQL brut doit utiliser les vrais noms de colonne.
 */
describe('fiche lieu : SQL brut sur les vrais noms de colonne', () => {
  const src = readFileSync(join(__dirname, 'places.service.ts'), 'utf8');
  it('la détection de fusion du programme utilise eventDate (colonne camelCase réelle)', () => {
    expect(src).toContain('b."eventDate" = a."eventDate"');
    expect(src).not.toContain('event_date');
  });
  it('les créneaux de mission se joignent par mission_id', () => {
    expect(src).toContain('s."mission_id" AS "missionId"');
    expect(src).toContain('m."id" = s."mission_id"');
    expect(src).not.toContain('s."missionId"');
  });
});
