import type { StructuredHealth } from './registration-health';

/** Statut de validation santé, distinct du statut d'inscription. */
export const HEALTH_STATUSES = ['TO_REVIEW', 'INFO_REQUESTED', 'FOLLOW_UP', 'VALIDATED'] as const;
export type HealthStatus = (typeof HEALTH_STATUSES)[number];
export const HEALTH_STATUS_LABELS: Record<HealthStatus, string> = {
  TO_REVIEW: 'À examiner',
  INFO_REQUESTED: 'Infos demandées',
  FOLLOW_UP: 'En suivi',
  VALIDATED: 'Validé',
};

/** Signaux : une catégorie par pastille, jamais le détail médical. */
export const HEALTH_SIGNALS = ['TREATMENT', 'ALLERGY', 'ADAPTATION', 'VACCINES', 'VIGILANCE'] as const;
export type HealthSignal = (typeof HEALTH_SIGNALS)[number];
export const HEALTH_SIGNAL_LABELS: Record<HealthSignal, string> = {
  TREATMENT: 'Traitement',
  ALLERGY: 'Allergie',
  ADAPTATION: 'Adaptation',
  VACCINES: 'Vaccins',
  VIGILANCE: 'Vigilance',
};

const ALLERGY_ITEMS = ['foodAllergy', 'animalAllergy', 'pollenAllergy', 'drugAllergy'];
const ADAPTATION_ITEMS = [
  'communicate', 'express', 'cognitive', 'intellectual', 'motor', 'sensory', 'multiple', 'attention',
  'dys', 'neurodevelopment', 'devices', 'hearingAid', 'insoles', 'bone',
];
const VIGILANCE_ITEMS = ['asthma', 'neurological', 'mood', 'eating', 'sleepDisorder'];

/**
 * Signaux d'une fiche, d'après les choix explicites « Oui » de la famille, les catégories
 * alimentaires et l'absence de justificatif de vaccins. Un champ vide ne vaut jamais « Non » :
 * ici il ne crée pas de signal, sauf pour les vaccins où l'absence d'information est le signal.
 */
export function healthSignals(health: StructuredHealth): HealthSignal[] {
  const yes = (id: string) => health.presence?.[id] === 'YES';
  const out: HealthSignal[] = [];
  if (yes('treatment')) out.push('TREATMENT');
  if (health.foodAllergens.length || ALLERGY_ITEMS.some(yes)) out.push('ALLERGY');
  if (ADAPTATION_ITEMS.some(yes)) out.push('ADAPTATION');
  const a = health.answers;
  const vaccineInfo =
    !!a['vaccinations']?.trim() ||
    !!a['vaccineDocument']?.trim() ||
    Object.keys(a).some((k) => /^vaccine_\d+_(name|date)$/.test(k) && a[k]?.trim());
  if (!vaccineInfo) out.push('VACCINES');
  if (VIGILANCE_ITEMS.some(yes)) out.push('VIGILANCE');
  return out;
}

/** Groupes de suivi proposés au départ, et le signal qui les suggère. */
export const HEALTH_PRESET_GROUPS: readonly { key: string; name: string; signal: HealthSignal }[] = [
  { key: 'TREATMENT', name: 'Traitement à gérer', signal: 'TREATMENT' },
  { key: 'FOOD_ALLERGY', name: 'Allergie alimentaire', signal: 'ALLERGY' },
  { key: 'ADAPTATION', name: 'Adaptation à prévoir', signal: 'ADAPTATION' },
  { key: 'VIGILANCE', name: 'Vigilance', signal: 'VIGILANCE' },
];

export interface TransitionContext {
  attested: boolean;
  signals: number;
  /** Personne qui a classé le dossier en suivi, s'il l'est. */
  followUpBy: string | null;
  actor: string;
}

/**
 * Règles de validation. Pas de validation sans attestation. Un dossier en suivi demande un second
 * regard : la personne qui l'a classé en suivi ne peut pas le valider seule.
 * Renvoie un message d'erreur, ou null si le changement est permis.
 */
export function transitionError(from: HealthStatus, to: HealthStatus, ctx: TransitionContext): string | null {
  if (from === to) return null;
  if (to === 'VALIDATED') {
    if (!ctx.attested) return "Attestation manquante : la fiche ne peut pas être validée avant l'attestation de la famille.";
    if (from === 'FOLLOW_UP' && ctx.followUpBy && ctx.followUpBy.toLowerCase() === ctx.actor.toLowerCase())
      return 'Second regard requis : un dossier en suivi doit être validé par une autre personne que celle qui l’a classé en suivi.';
  }
  return null;
}

/** Validation en lot : seulement les dossiers à examiner, attestés et sans aucun signal. */
export function canBulkValidate(row: { status: HealthStatus; attested: boolean; signals: unknown[] }): boolean {
  return row.status === 'TO_REVIEW' && row.attested && row.signals.length === 0;
}
