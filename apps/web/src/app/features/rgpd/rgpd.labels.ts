import { RgpdActor, RgpdAlertStatus, RgpdAuditAction, RgpdDataCategory } from './rgpd-api.service';

export const RGPD_ACTION_LABELS: Record<RgpdAuditAction, string> = {
  CREATE: 'Création',
  UPDATE: 'Modification',
  DELETE: 'Suppression',
  VIEW: 'Consultation',
  EXPORT: 'Export',
};

export const RGPD_ACTION_APPEARANCE: Record<RgpdAuditAction, string> = {
  CREATE: 'success',
  UPDATE: 'warning',
  DELETE: 'danger',
  VIEW: 'info',
  EXPORT: 'neutral',
};

export const RGPD_CATEGORY_LABELS: Record<RgpdDataCategory, string> = {
  PARTICIPANTS: 'Participants',
  SANTE: 'Santé',
  BENEVOLES: 'Bénévoles',
  FAMILLES_ACCUEIL: "Familles d'accueil",
  AUTRE: 'Autre',
};

export const RGPD_ALERT_STATUS_LABELS: Record<RgpdAlertStatus, string> = {
  OPEN: 'À examiner',
  RESOLVED: 'Traitée',
  FALSE_POSITIVE: 'Fausse alerte',
};

/** Libellés lisibles des types d'éléments (tables) les plus courants dans le journal. */
export const RGPD_ENTITY_LABELS: Record<string, string> = {
  participants: 'Participant',
  participant_health: 'Dossier santé',
  volunteers: 'Bénévole',
  volunteer_teams: 'Équipe de bénévoles',
  volunteer_missions: 'Mission bénévole',
  host_families: "Famille d'accueil",
  hosting_groups: "Groupe d'hébergement",
  teams: 'Équipe (jeunes)',
  team_participants: 'Affectation équipe',
  program_sequences: 'Créneau du programme',
  places: 'Lieu',
  trajets: 'Trajet',
  users: 'Compte utilisateur',
  rgpd_audit_events: 'Journal RGPD',
};

export function rgpdEntityLabel(entityType: string): string {
  return RGPD_ENTITY_LABELS[entityType] ?? entityType;
}

export function rgpdFormatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return (
    date.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }) +
    ' ' +
    date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
  );
}

/** « email » ou « email · Rôle, Rôle +2 » pour reconnaître la personne et son rôle. */
export function rgpdActorLabel(actor: RgpdActor | null | undefined): string {
  if (!actor) return 'Compte supprimé';
  const roles = actor.roles ?? [];
  if (roles.length === 0) return actor.email;
  const shown = roles.slice(0, 2).join(', ');
  return `${actor.email} · ${shown}${roles.length > 2 ? ` +${roles.length - 2}` : ''}`;
}

export const RGPD_RULE_LABELS: Record<string, string> = {
  SENSITIVE_EXPORT: 'Export de données sensibles',
  SENSITIVE_BURST: 'Rafale de consultations',
  OFF_HOURS: 'Accès hors plage habituelle',
};

export function rgpdRuleLabel(rule: string): string {
  return RGPD_RULE_LABELS[rule] ?? rule;
}
