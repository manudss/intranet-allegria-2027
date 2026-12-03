export type MenuItem = {
  label: string;
  path: string;
  icon: string;
};

export type MenuGroup = {
  label: string;
  icon: string;
  items: MenuItem[];
};

/**
 * Structure du menu latéral (réorganisation validée par Emmanuel, décembre 2026).
 * Les droits d'accès ne sont PAS listés ici : ils sont lus dans la config des routes
 * (même source que roleGuard) — voir `visibleMenuEntries`.
 */
export const NAV_GROUPS: MenuGroup[] = [
  {
    label: 'Participants',
    icon: '@tui.clipboard-list',
    items: [
      { label: 'Inscriptions des familles', path: '/inscriptions-familles', icon: '@tui.clipboard-list' },
      { label: 'Participants', path: '/participants', icon: '@tui.users' },
      { label: 'Notes sur les participants', path: '/suivi-notes', icon: '@tui.message-square' },
    ],
  },
  {
    label: 'Équipes',
    icon: '@tui.users-round',
    items: [
      { label: 'Équipes de rassemblement', path: '/equipes', icon: '@tui.users-round' },
      { label: 'Groupes de rassemblement', path: '/groupes-rassemblement', icon: '@tui.layers' },
      { label: 'Répartition des jeunes', path: '/equipes/repartition', icon: '@tui.shuffle' },
    ],
  },
  {
    label: 'Hébergements',
    icon: '@tui.building',
    items: [
      { label: "Familles d'accueil", path: '/familles', icon: '@tui.home' },
      { label: 'Hébergement', path: '/hebergement', icon: '@tui.building' },
      { label: 'Transports', path: '/transports', icon: '@tui.bus' },
    ],
  },
  {
    label: 'Bénévoles',
    icon: '@tui.user-check',
    items: [
      { label: 'Bénévoles', path: '/benevoles', icon: '@tui.user-check' },
      { label: 'Répartition des bénévoles', path: '/benevoles/repartition', icon: '@tui.users-round' },
      { label: 'Équipes opérationnelles', path: '/equipes-operationnelles', icon: '@tui.users' },
      { label: 'Missions bénévoles', path: '/missions-benevoles', icon: '@tui.clipboard-list' },
    ],
  },
  {
    label: 'Logistique',
    icon: '@tui.map-pin',
    items: [{ label: 'Lieux', path: '/lieux', icon: '@tui.map-pin' }],
  },
  {
    label: 'Restauration',
    icon: '@tui.utensils',
    items: [{ label: 'Restauration : besoins', path: '/restauration-besoins', icon: '@tui.utensils' }],
  },
  {
    label: 'Délégations',
    icon: '@tui.calendar',
    items: [{ label: 'Délégations', path: '/rassemblement', icon: '@tui.calendar' }],
  },
  {
    label: 'Santé',
    icon: '@tui.heart-pulse',
    items: [{ label: 'Dossiers sanitaires', path: '/dossiers-sanitaires', icon: '@tui.heart-pulse' }],
  },
  {
    label: 'Planifications',
    icon: '@tui.calendar-clock',
    items: [
      { label: 'Agenda et ordonnancement', path: '/programme', icon: '@tui.calendar-clock' },
      { label: 'Consignes et documents', path: '/consignes-docs', icon: '@tui.file-text' },
    ],
  },
  {
    label: 'Pilotage',
    icon: '@tui.activity',
    items: [
      { label: 'Accueil', path: '/accueil', icon: '@tui.house' },
      { label: 'Tableau de bord Jour J', path: '/jour-j', icon: '@tui.activity' },
      { label: 'Incidents et demandes', path: '/incidents', icon: '@tui.triangle-alert' },
    ],
  },
  {
    label: "Contrôle d'accès",
    icon: '@tui.scan-line',
    items: [
      { label: 'Suivi des accès', path: '/acces/suivi', icon: '@tui.scan-line' },
      { label: 'Badges et impression', path: '/acces/impression', icon: '@tui.printer' },
      { label: 'Stock des badges', path: '/acces/badges', icon: '@tui.credit-card' },
      { label: 'Attribution et remplacement', path: '/acces/attribution', icon: '@tui.repeat' },
      { label: 'Autorisations de scan', path: '/acces/habilitations', icon: '@tui.shield-check' },
      { label: 'Configuration du contrôle', path: '/acces/configuration', icon: '@tui.settings' },
      { label: 'Journal des accès', path: '/acces/journal', icon: '@tui.file-text' },
    ],
  },
  {
    label: 'Administration',
    icon: '@tui.settings',
    items: [
      { label: 'Paramètres et rôles', path: '/parametres-roles', icon: '@tui.settings' },
      { label: 'Journal bénévoles', path: '/journal-benevoles', icon: '@tui.file-text' },
      { label: 'Données et exports', path: '/donnees-exports', icon: '@tui.database' },
    ],
  },
];
