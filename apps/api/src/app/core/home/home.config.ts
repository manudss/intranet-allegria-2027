/**
 * Réglages de l'accueil, modifiables ici (décision d'Emmanuel, 4 décembre 2026) :
 * - ouverture du rassemblement (J-0) : 31 octobre 2027 ;
 * - objectif de jeunes inscrits : 800 pour le moment.
 */
export const HOME_CONFIG = {
  eventOpenDate: '2027-10-31',
  youthObjective: 800,
  /** Nombre de groupes de rassemblement non remplis affichés (tirés au hasard). */
  gatheringGroupsShown: 5,
} as const;

/** Jours entiers jusqu'à la date donnée (0 si passée), calculés à minuit UTC. */
export function daysUntil(isoDate: string, now: Date = new Date()): number {
  const target = Date.parse(`${isoDate}T00:00:00Z`);
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.max(0, Math.round((target - today) / 86_400_000));
}
