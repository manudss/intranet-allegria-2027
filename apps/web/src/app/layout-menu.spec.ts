import { describe, expect, it } from 'vitest';
import { NAV_GROUPS } from './layout-menu';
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

  it('contient 32 entrées, sans le Glossaire', () => {
    const items = NAV_GROUPS.flatMap((g) => g.items);
    expect(items).toHaveLength(32);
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
