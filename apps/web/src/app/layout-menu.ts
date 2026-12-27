import { ROUTE_MODULES } from './core/route-modules';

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
      { label: 'Listes de diffusion', path: '/listes-diffusion', icon: '@tui.mail' },
    ],
  },
  {
    label: 'Logistique',
    icon: '@tui.map-pin',
    items: [
      { label: 'Lieux', path: '/lieux', icon: '@tui.map-pin' },
      { label: 'Trajets', path: '/trajets', icon: '@tui.route' },
    ],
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
      { label: 'Mon profil', path: '/mon-profil', icon: '@tui.user' },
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
      { label: 'Utilisateurs', path: '/utilisateurs', icon: '@tui.users' },
      { label: 'Paramètres et rôles', path: '/parametres-roles', icon: '@tui.settings' },
      { label: 'Journal bénévoles', path: '/journal-benevoles', icon: '@tui.file-text' },
      { label: 'RGPD · Traçabilité', path: '/rgpd', icon: '@tui.shield-check' },
      { label: 'Données et exports', path: '/donnees-exports', icon: '@tui.database' },
    ],
  },
];

/**
 * Le menu tel qu'il est rendu : soit un groupe dépliable, soit un lien direct
 * (groupe dont une seule page reste visible après filtrage par rôles).
 */
export type MenuEntry =
  | { kind: 'group'; label: string; icon: string; items: MenuItem[] }
  | { kind: 'link'; label: string; icon: string; path: string };

export type PageEntry = {
  label: string;
  path: string;
  roles: string[];
};

type RouteLike = {
  path?: string;
  title?: unknown;
  redirectTo?: unknown;
  data?: unknown;
  children?: RouteLike[];
};

function shellChildren(routes: RouteLike[]): RouteLike[] {
  return routes.find((route) => route.path === '' && route.children)?.children ?? [];
}

function rolesOf(route: RouteLike): string[] {
  return (route.data as { roles?: string[] } | undefined)?.roles ?? [];
}

/** Rôles requis par chemin, lus dans la config des routes : même source que roleGuard. */
export function routeRolesByPath(routes: RouteLike[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const route of shellChildren(routes)) {
    if (route.path === undefined || route.path.includes(':') || route.redirectTo) continue;
    map.set(`/${route.path}`, rolesOf(route));
  }
  return map;
}

/**
 * Module de droits (matrice d'accès) de chaque page du menu, quand il est évident. Sert seulement à
 * masquer une page dont le compte n'a aucun droit de lecture : le serveur reste seul juge.
 */
export const MENU_MODULES = ROUTE_MODULES;

/**
 * Une page est visible si le compte a l'un de ses rôles OU un droit « Voir » sur son module
 * (`right` : vrai, faux, ou null si inconnu : droits non chargés ou page sans module).
 * Une page sans rôle requis n'est cachée que si le droit est connu et absent.
 */
function canSee(
  roles: string[] | undefined,
  hasAnyRole: (roles: string[]) => boolean,
  right: boolean | null = null,
): boolean {
  if (!roles || roles.length === 0) return right !== false;
  return hasAnyRole(roles) || right === true;
}

/**
 * Filtre le menu selon les rôles de l'utilisateur (règle du roleGuard, sans liste dupliquée) :
 * un groupe sans page autorisée disparaît ; un groupe réduit à une seule page autorisée
 * devient un lien direct. Les groupes définis avec une seule page restent des groupes.
 */
export function filterMenu(
  groups: MenuGroup[],
  rolesByPath: Map<string, string[]>,
  hasAnyRole: (roles: string[]) => boolean,
  hasModuleRight: (path: string) => boolean | null = () => null,
): MenuEntry[] {
  const entries: MenuEntry[] = [];
  for (const group of groups) {
    const items = group.items.filter(
      (item) => canSee(rolesByPath.get(item.path), hasAnyRole, hasModuleRight(item.path)),
    );
    if (items.length === 0) continue;
    if (items.length === 1 && group.items.length > 1) {
      entries.push({ kind: 'link', label: items[0].label, icon: items[0].icon, path: items[0].path });
    } else {
      entries.push({ kind: 'group', label: group.label, icon: group.icon, items });
    }
  }
  return entries;
}

/**
 * Pages cherchables via « Aller à… » : toutes les pages titrées des routes, y compris
 * celles hors menu (Glossaire, rapports d'accès…), avec leurs rôles (même source que roleGuard).
 */
export function searchablePages(routes: RouteLike[]): PageEntry[] {
  const pages: PageEntry[] = [];
  for (const route of shellChildren(routes)) {
    if (!route.path || route.path.includes(':') || route.redirectTo || !route.title) continue;
    pages.push({ label: String(route.title), path: `/${route.path}`, roles: rolesOf(route) });
  }
  return pages;
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/** Pages autorisées dont le libellé correspond à la recherche (accents et casse ignorés). */
export function filterPages(
  pages: PageEntry[],
  query: string,
  hasAnyRole: (roles: string[]) => boolean,
): PageEntry[] {
  const needle = normalize(query.trim());
  return pages.filter(
    (page) => canSee(page.roles, hasAnyRole) && (!needle || normalize(page.label).includes(needle)),
  );
}
