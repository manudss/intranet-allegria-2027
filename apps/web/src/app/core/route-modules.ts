/**
 * Module de droits (matrice d'accès) de chaque page, quand il est évident. Sert à aligner le menu et
 * les gardes de routes sur les droits (matrice + exceptions individuelles), pas seulement sur les rôles.
 * Le serveur reste seul juge : ce tableau ne fait qu'éviter d'afficher ou de fermer une page à tort.
 */
export const ROUTE_MODULES: Record<string, string> = {
  '/inscriptions-familles': 'PARTICIPANTS',
  '/participants': 'PARTICIPANTS',
  '/suivi-notes': 'PERSON_NOTES',
  '/equipes': 'GATHERING_TEAMS',
  '/equipes/repartition': 'GATHERING_TEAMS',
  '/groupes-rassemblement': 'GATHERING_GROUPS',
  '/familles': 'HOST_FAMILIES',
  '/hebergement': 'HOUSING',
  '/transports': 'TRANSPORT',
  '/benevoles': 'VOLUNTEER_DIRECTORY',
  '/benevoles/repartition': 'VOLUNTEER_DIRECTORY',
  '/equipes-operationnelles': 'OPERATIONAL_TEAMS',
  '/missions-benevoles': 'OPERATIONAL_TEAMS',
  '/listes-diffusion': 'OPERATIONAL_TEAMS',
  '/lieux': 'PLACES',
  '/trajets': 'AGENDA',
  '/restauration-besoins': 'CATERING',
  '/dossiers-sanitaires': 'HEALTH',
  '/programme': 'AGENDA',
  '/programme/journal': 'AGENDA',
  '/jour-j': 'DASHBOARD',
  '/suivi-operationnel': 'DASHBOARD',
  '/acces/impression': 'BADGES',
  '/acces/badges': 'BADGES',
  '/acces/attribution': 'BADGES',
  '/journal-benevoles': 'AUDIT',
  '/rgpd': 'AUDIT',
  '/consignes-docs/gestion': 'DOCUMENTS',
  '/parametres-roles': 'ADMIN',
  '/donnees-exports': 'ADMIN',
  '/utilisateurs': 'ADMIN',
};

export const MODULE_LABELS: Record<string, string> = {
  PARTICIPANTS: 'Inscriptions et participants',
  PERSON_NOTES: 'Notes sur les personnes',
  HEALTH: 'Dossiers santé',
  HOST_FAMILIES: "Familles d'accueil",
  HOUSING: 'Hébergement et placement',
  GATHERING_TEAMS: 'Équipes de rassemblement',
  GATHERING_GROUPS: 'Groupes de rassemblement',
  VOLUNTEER_DIRECTORY: 'Annuaire des bénévoles',
  OPERATIONAL_TEAMS: 'Équipes opérationnelles et missions',
  AGENDA: 'Agenda et programme',
  PLACES: 'Lieux et salles',
  DASHBOARD: 'Tableau de bord Jour J et incidents',
  BADGES: 'Badges et impression',
  SCAN: 'Scan sur le terrain',
  CATERING: 'Restauration',
  TRANSPORT: 'Transports',
  DOCUMENTS: 'Consignes et documents',
  AUDIT: 'Journal et audit',
  ADMIN: 'Utilisateurs, droits et exports',
};

/** Chemin sans paramètres de requête ni identifiants de fin (ex. /programme/evenements/12). */
export function moduleOfPath(url: string): string | null {
  const path = url.split(/[?#]/)[0];
  if (ROUTE_MODULES[path]) return ROUTE_MODULES[path];
  if (path.startsWith('/programme/')) return 'AGENDA';
  return null;
}
