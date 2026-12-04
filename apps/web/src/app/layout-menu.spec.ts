import { describe, expect, it } from 'vitest';
import {
  NAV_GROUPS,
  filterMenu,
  filterPages,
  routeRolesByPath,
  searchablePages,
} from './layout-menu';
import { appRoutes } from './app.routes';

/** Chemins de premier niveau déclarés dans la config des routes (enfants de la coque). */
function knownPaths(): Set<string> {
  const shell = appRoutes.find((route) => route.path === '' && route.children);
  return new Set((shell?.children ?? []).filter((r) => !r.redirectTo).map((r) => `/${r.path}`));
}

describe('NAV_GROUPS (structure du menu)', () => {
  it('contient les 12 groupes dans l’ordre validé', () => {
    expect(NAV_GROUPS.map((g) => g.label)).toEqual([
      'Participants',
      'Équipes',
      'Hébergements',
      'Bénévoles',
      'Logistique',
      'Restauration',
      'Délégations',
      'Santé',
      'Planifications',
      'Pilotage',
      "Contrôle d'accès",
      'Administration',
    ]);
  });

  it('contient 34 entrées, sans le Glossaire', () => {
    const items = NAV_GROUPS.flatMap((g) => g.items);
    expect(items).toHaveLength(34);
    expect(items.some((i) => i.path === '/glossaire')).toBe(false);
  });

  it('n’a que des chemins uniques qui existent dans les routes', () => {
    const paths = NAV_GROUPS.flatMap((g) => g.items.map((i) => i.path));
    expect(new Set(paths).size).toBe(paths.length);
    const known = knownPaths();
    for (const path of paths) {
      expect(known.has(path), `chemin inconnu des routes : ${path}`).toBe(true);
    }
  });
});

const rolesByPath = routeRolesByPath(appRoutes);
const withRoles = (roles: string[]) => (required: string[]) =>
  required.some((role) => roles.includes(role));

describe('filterMenu (droits, même règle que roleGuard)', () => {
  it('lit les rôles depuis la config des routes (ex. /acces/suivi)', () => {
    expect(rolesByPath.get('/acces/suivi')).toEqual(['ADMIN', 'BADGE_MANAGER']);
    expect(rolesByPath.get('/accueil')).toEqual([]);
  });

  it('avec tous les rôles : les 12 groupes et les 34 entrées, toutes en groupes', () => {
    const allRoles = [
      'ADMIN',
      'COORDINATOR',
      'HEALTH',
      'ANIMATOR',
      'VOLUNTEERS',
      'LOGISTICS',
      'VIEWER',
      'CATERING',
      'BADGE_MANAGER',
    ];
    const entries = filterMenu(NAV_GROUPS, rolesByPath, withRoles(allRoles));
    expect(entries).toHaveLength(12);
    expect(entries.every((entry) => entry.kind === 'group')).toBe(true);
    const items = entries.flatMap((entry) => (entry.kind === 'group' ? entry.items : [entry]));
    expect(items).toHaveLength(34);
  });

  it('masque une page sans droit de lecture sur son module, même si le rôle passe', () => {
    const allRoles = ['ADMIN', 'COORDINATOR', 'HEALTH', 'ANIMATOR', 'VOLUNTEERS', 'LOGISTICS', 'VIEWER', 'CATERING', 'BADGE_MANAGER'];
    const entries = filterMenu(NAV_GROUPS, rolesByPath, withRoles(allRoles), (path) => path !== '/hebergement');
    const paths = entries.flatMap((e) => (e.kind === 'group' ? e.items.map((i) => i.path) : [e.path]));
    expect(paths).not.toContain('/hebergement');
    expect(paths).toContain('/familles');
  });

  it("l'admin démo (ADMIN seul) ne voit ni Santé (HEALTH) ni Restauration (CATERING)", () => {
    const entries = filterMenu(NAV_GROUPS, rolesByPath, withRoles(['ADMIN']));
    const labels = entries.map((entry) => entry.label);
    expect(entries).toHaveLength(10);
    expect(labels).not.toContain('Santé');
    expect(labels).not.toContain('Restauration');
    expect(entries.every((entry) => entry.kind === 'group')).toBe(true);
  });

  it('sans rôle : groupes vides masqués, groupe réduit à une page rendu en lien direct', () => {
    const entries = filterMenu(NAV_GROUPS, rolesByPath, () => false);
    const labels = entries.map((entry) => entry.label);
    expect(labels).not.toContain('Santé'); // HEALTH uniquement
    expect(labels).not.toContain('Restauration'); // CATERING uniquement
    expect(labels).not.toContain("Contrôle d'accès"); // BADGE_MANAGER uniquement

    // « Bénévoles » (4 pages) réduit à la seule page ouverte /benevoles : lien direct
    const benevoles = entries.find((entry) => entry.label === 'Bénévoles');
    expect(benevoles).toMatchObject({ kind: 'link', path: '/benevoles' });

    // « Planifications » réduit à « Consignes et documents » : lien direct
    const consignes = entries.find((entry) => entry.label === 'Consignes et documents');
    expect(consignes).toMatchObject({ kind: 'link', path: '/consignes-docs' });

    // « Logistique » n'a qu'une page par définition : reste un groupe
    const logistique = entries.find((entry) => entry.label === 'Logistique');
    expect(logistique?.kind).toBe('group');
  });

  it('un animateur voit les pages ANIMATOR sans perdre les pages ouvertes', () => {
    const entries = filterMenu(NAV_GROUPS, rolesByPath, withRoles(['ANIMATOR']));
    const equipes = entries.find((entry) => entry.label === 'Équipes');
    expect(equipes?.kind).toBe('group');
    if (equipes?.kind === 'group') {
      expect(equipes.items.map((item) => item.path)).toContain('/equipes/repartition');
    }
    const benevoles = entries.find((entry) => entry.label === 'Bénévoles');
    expect(benevoles?.kind).toBe('group');
    if (benevoles?.kind === 'group') {
      expect(benevoles.items.map((item) => item.path)).toEqual([
        '/benevoles',
        '/missions-benevoles',
      ]);
    }
  });
});

describe('searchablePages / filterPages (« Aller à… »)', () => {
  it('couvre les pages titrées, y compris hors menu, sans les routes à paramètre', () => {
    const pages = searchablePages(appRoutes);
    const paths = pages.map((page) => page.path);
    expect(paths).toContain('/glossaire');
    expect(paths).toContain('/acces/dashboard');
    expect(paths.every((path) => !path.includes(':'))).toBe(true);
    expect(pages.find((page) => page.path === '/acces/suivi')?.roles).toEqual([
      'ADMIN',
      'BADGE_MANAGER',
    ]);
  });

  it('recherche insensible aux accents et à la casse, limitée aux pages autorisées', () => {
    const pages = searchablePages(appRoutes);
    const nobody = () => false;
    expect(filterPages(pages, 'GLOSS', nobody).map((page) => page.path)).toEqual(['/glossaire']);
    expect(filterPages(pages, 'acces', withRoles(['BADGE_MANAGER'])).length).toBeGreaterThan(0);
    expect(filterPages(pages, 'sanitaires', nobody)).toEqual([]);
    expect(filterPages(pages, '', nobody).some((page) => page.path === '/accueil')).toBe(true);
  });
});

describe('droits individuels : exception accordée par un admin', () => {
  it('une page réservée à un rôle devient visible avec le droit Voir sur son module', () => {
    const none = () => false;
    const without = filterMenu(NAV_GROUPS, rolesByPath, none, () => null);
    const paths = (entries: ReturnType<typeof filterMenu>) =>
      entries.flatMap((e) => (e.kind === 'group' ? e.items.map((i) => i.path) : [e.path]));
    expect(paths(without)).not.toContain('/dossiers-sanitaires');
    const withRight = filterMenu(NAV_GROUPS, rolesByPath, none, (path) => (path === '/dossiers-sanitaires' ? true : null));
    expect(paths(withRight)).toContain('/dossiers-sanitaires');
  });
});
