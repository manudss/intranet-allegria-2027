import { managedListAddress } from './mailing-list-plan';
import type { VolunteerListRule } from './volunteer-list-projection';

export const LIST_POLICIES = ['team-discussion', 'moderated-broadcast', 'copil-broadcast'] as const;
export const LIST_AUDIENCES = [
  'only-team',
  'team-and-descendants',
  'preparation-instance',
  'preparation-branch',
  'operational-branch',
  'all-volunteers',
] as const;
export type ListPolicy = (typeof LIST_POLICIES)[number];
export type ListAudience = (typeof LIST_AUDIENCES)[number];
export type OrganizationKind = 'COPIL' | 'COMMISSION' | 'SUB_COMMISSION' | 'TEAM';

/** Ligne de configuration telle qu'elle est stockée, sans adresse calculée. */
export interface MailingListConfig {
  id: number;
  teamId: number;
  localPart: string;
  policy: ListPolicy;
  audience: ListAudience;
  managerTeamId: number;
  includeManagersInAudience: boolean;
  weeklyDigestEnabled: boolean;
  enabled: boolean;
}

export interface ListConfigInput {
  localPart: string;
  policy: string;
  audience: string;
  teamKind: OrganizationKind;
  managerKind: OrganizationKind;
  /** Le gestionnaire est le nœud lui-même ou l'un de ses ancêtres. */
  managerInChain: boolean;
}

const MANAGER_KINDS: readonly OrganizationKind[] = ['COPIL', 'COMMISSION', 'SUB_COMMISSION'];
const PREPARATION_ONLY: readonly ListAudience[] = [
  'preparation-instance',
  'preparation-branch',
  'operational-branch',
];
const BRANCH_AUDIENCES: readonly ListAudience[] = [
  'team-and-descendants',
  'preparation-branch',
  'operational-branch',
];

/**
 * Mêmes règles que la projection, vérifiées avant l'écriture pour renvoyer un message clair
 * plutôt qu'un blocage silencieux au moment de la synchronisation.
 */
export function listConfigErrors(input: ListConfigInput): string[] {
  const errors: string[] = [];
  try {
    managedListAddress(`${input.localPart}@listes.example`);
  } catch {
    errors.push('alias-invalide');
  }
  if (!LIST_POLICIES.includes(input.policy as ListPolicy)) errors.push('politique-inconnue');
  if (!LIST_AUDIENCES.includes(input.audience as ListAudience)) errors.push('audience-inconnue');
  if (errors.length) return errors;

  const policy = input.policy as ListPolicy;
  const audience = input.audience as ListAudience;
  const copil = input.teamKind === 'COPIL';
  if (copil) {
    if (audience !== 'all-volunteers') errors.push('audience-copil-invalide');
    if (policy !== 'copil-broadcast') errors.push('politique-copil-invalide');
    if (input.managerKind !== 'COPIL') errors.push('gestionnaire-copil-requis');
  } else {
    if (audience === 'all-volunteers') errors.push('audience-tous-reservee-au-copil');
    if (policy === 'copil-broadcast') errors.push('politique-copil-reservee-au-copil');
  }
  if (BRANCH_AUDIENCES.includes(audience) && policy !== 'moderated-broadcast') {
    errors.push('politique-diffusion-requise');
  }
  if (PREPARATION_ONLY.includes(audience) && !['COMMISSION', 'SUB_COMMISSION'].includes(input.teamKind)) {
    errors.push('audience-reservee-aux-commissions');
  }
  if (!MANAGER_KINDS.includes(input.managerKind)) errors.push('gestionnaire-hors-organigramme');
  if (!input.managerInChain) errors.push('gestionnaire-hors-branche');
  return errors;
}

/** Réglage proposé pour un nouveau nœud : diffusion de branche pour une commission. */
export function defaultListPolicy(teamKind: OrganizationKind): {
  policy: ListPolicy;
  audience: ListAudience;
} {
  if (teamKind === 'COPIL') return { policy: 'copil-broadcast', audience: 'all-volunteers' };
  if (teamKind === 'TEAM') return { policy: 'team-discussion', audience: 'only-team' };
  return { policy: 'moderated-broadcast', audience: 'team-and-descendants' };
}

/** Partie locale proposée à partir du code d'équipe, en minuscules dans l'espace `alegria-`. */
export function suggestedLocalPart(code: string): string {
  const slug = code
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `alegria-${slug || 'liste'}`;
}

/** Règle transmise à la projection, identique à celle que lira la synchronisation. */
export function toListRule(config: MailingListConfig, address: string): VolunteerListRule {
  return {
    teamId: config.teamId,
    address,
    policy: config.policy,
    weeklyDigestEnabled: config.weeklyDigestEnabled,
    audience: config.audience,
    managerTeamId: config.managerTeamId,
    includeManagersInAudience: config.includeManagersInAudience,
  };
}
