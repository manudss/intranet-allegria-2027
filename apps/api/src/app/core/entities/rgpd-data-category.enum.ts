/** Catégories de données suivies par la traçabilité RGPD. */
export enum RgpdDataCategory {
  PARTICIPANTS = 'PARTICIPANTS',
  SANTE = 'SANTE',
  BENEVOLES = 'BENEVOLES',
  FAMILLES_ACCUEIL = 'FAMILLES_ACCUEIL',
  AUTRE = 'AUTRE',
}

/** Catégories dont la simple consultation est sensible et donc journalisée. */
export const RGPD_SENSITIVE_CATEGORIES: readonly RgpdDataCategory[] = [
  RgpdDataCategory.PARTICIPANTS,
  RgpdDataCategory.SANTE,
  RgpdDataCategory.BENEVOLES,
  RgpdDataCategory.FAMILLES_ACCUEIL,
];
