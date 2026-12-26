import { DataSource } from 'typeorm';
import { Place, Trajet, TrajetStatus } from '../../app/core/entities';
import { computeMetrics } from '../../app/core/trajets/trajet-metrics';
import type { TrajetGeometry, TrajetPost, TrajetVigilance } from '../../app/core/entities';

type DemoTrajet = {
  name: string;
  from: string;
  to: string;
  status: TrajetStatus;
  /** Décalage (en degrés) des deux points intermédiaires : tracé fictif tracé à la main, sans rue réelle. */
  bend: [number, number];
  steps: string[];
  vigilances: { at: number; label: string; note: string }[];
  posts?: { at: number; label: string; volunteersNeeded: number; instruction: string }[];
  walkSpeedKmh?: number;
  marginMinutes?: number;
};

/**
 * Trajets FICTIFS de démonstration entre des lieux du référentiel (voir places-demo-seed.ts).
 * Les tracés sont des lignes brisées inventées entre les points GPS des lieux : aucune rue réelle,
 * aucune donnée personnelle. À remplacer par les tracés choisis par les bénévoles.
 */
export const TRAJETS_DEMO_SEED: readonly DemoTrajet[] = [
  {
    name: 'Grande salle vers restaurant scolaire (exemple)',
    from: 'Grande salle (exemple)', to: 'Restaurant scolaire (exemple)', status: TrajetStatus.VALIDATED,
    bend: [0.0003, 0.0004],
    steps: ['Sortir par la porte principale', 'Suivre le trottoir de droite', 'Entrer par le portail du restaurant'],
    vigilances: [{ at: 0.5, label: 'Traversée de rue (exemple)', note: 'Deux bénévoles bloquent le passage le temps que le groupe traverse.' }],
    posts: [{ at: 0.5, label: 'Poste traversée (exemple)', volunteersNeeded: 2, instruction: 'Arrêter la circulation, gilet jaune, laisser passer tout le groupe.' }],
  },
  {
    name: 'Restaurant scolaire vers grande salle (exemple)',
    from: 'Restaurant scolaire (exemple)', to: 'Grande salle (exemple)', status: TrajetStatus.VALIDATED,
    bend: [-0.0003, -0.0004],
    steps: ['Sortir par le portail du restaurant', 'Suivre le trottoir de gauche', 'Entrer par la porte principale'],
    vigilances: [{ at: 0.5, label: 'Traversée de rue (exemple)', note: 'Même passage qu\'à l\'aller.' }],
  },
  {
    name: 'Salle des fêtes vers halle (exemple)',
    from: 'Salle des fêtes (exemple)', to: 'Halle (exemple)', status: TrajetStatus.TO_SCOUT,
    bend: [0.0005, -0.0003],
    steps: ['Traverser la place', 'Longer le bâtiment', 'Arriver à l\'entrée de la halle'],
    vigilances: [{ at: 0.4, label: 'Passage étroit (exemple)', note: 'Passer en file par deux.' }],
  },
  {
    name: 'Grande salle vers lycée branche TA (exemple)',
    from: 'Grande salle (exemple)', to: 'Lycée branche TA (exemple)', status: TrajetStatus.TO_SCOUT,
    bend: [0.0006, 0.0002],
    steps: ['Prendre la grande allée', 'Monter par le chemin piéton', 'Entrer par la cour'],
    vigilances: [
      { at: 0.35, label: 'Feu piéton (exemple)', note: 'Attendre le vert pour tout le groupe.' },
      { at: 0.7, label: 'Montée (exemple)', note: 'Prévoir un rythme plus lent.' },
    ],
    posts: [{ at: 0.35, label: 'Poste feu piéton (exemple)', volunteersNeeded: 1, instruction: 'Compter les personnes qui ont traversé.' }],
    marginMinutes: 15,
  },
  {
    name: 'Gare routière vers grande salle (exemple)',
    from: 'Gare routière (exemple)', to: 'Grande salle (exemple)', status: TrajetStatus.DRAFT,
    bend: [-0.0004, 0.0005],
    steps: ['Sortir du quai', 'Rejoindre le trottoir principal', 'Arriver devant la grande salle'],
    vigilances: [],
  },
  {
    name: 'Grande salle vers halle des sports (exemple)',
    from: 'Grande salle (exemple)', to: 'Halle des sports (exemple)', status: TrajetStatus.DRAFT,
    bend: [0.0004, -0.0006],
    steps: ['Prendre la rue principale vers le sud', 'Tourner vers le stade', 'Entrer par le parvis de la halle'],
    vigilances: [{ at: 0.6, label: 'Grand carrefour (exemple)', note: 'À reconnaître à pied avant de valider.' }],
    walkSpeedKmh: 2.5,
    marginMinutes: 15,
  },
  {
    name: 'Parking vers salle des fêtes (exemple)',
    from: 'Parking (exemple)', to: 'Salle des fêtes (exemple)', status: TrajetStatus.VALIDATED,
    bend: [0.0002, 0.0003],
    steps: ['Sortir du parking par le côté piéton', 'Suivre la rue jusqu\'à la place', 'Entrer par la salle des fêtes'],
    vigilances: [],
  },
];

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function r6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

/** Ligne brisée fictive : départ, deux points décalés, arrivée. Coordonnées [longitude, latitude]. */
export function demoLine(a: Place, b: Place, bend: [number, number]): [number, number][] {
  const p = (t: number, k: number): [number, number] => [
    r6(lerp(a.longitude as number, b.longitude as number, t) + bend[0] * k),
    r6(lerp(a.latitude as number, b.latitude as number, t) + bend[1] * k),
  ];
  return [
    [a.longitude as number, a.latitude as number],
    p(0.33, 1),
    p(0.66, 0.6),
    [b.longitude as number, b.latitude as number],
  ];
}

/**
 * Ajoute les trajets de démonstration. IDEMPOTENT, SANS PURGE, SANS ÉCRASEMENT : un trajet retrouvé par son
 * nom est conservé tel quel (les modifications des bénévoles ne sont jamais écrasées). Un trajet dont un lieu
 * manque ou n'a pas de GPS est ignoré. Ne lie aucun créneau.
 */
export async function insertTrajetsDemo(dataSource: Pick<DataSource, 'getRepository' | 'query'>): Promise<{ created: number; skipped: number }> {
  const places = await dataSource.getRepository(Place).find();
  const byName = new Map(places.map((p) => [p.name.toLowerCase(), p]));
  const repo = dataSource.getRepository(Trajet);
  let created = 0;
  let skipped = 0;
  for (const seed of TRAJETS_DEMO_SEED) {
    const from = byName.get(seed.from.toLowerCase());
    const to = byName.get(seed.to.toLowerCase());
    if (!from || !to || from.latitude == null || from.longitude == null || to.latitude == null || to.longitude == null) {
      skipped++;
      continue;
    }
    const exists = await repo.createQueryBuilder('t').where('LOWER(t.name) = LOWER(:n)', { n: seed.name }).getCount();
    if (exists) {
      skipped++;
      continue;
    }
    const coordinates = demoLine(from, to, seed.bend);
    const geometry: TrajetGeometry = { type: 'LineString', coordinates };
    const speed = seed.walkSpeedKmh ?? 3;
    const margin = seed.marginMinutes ?? 10;
    const m = computeMetrics(geometry, speed, margin);
    const onLine = (at: number): { longitude: number; latitude: number } => {
      const i = Math.min(coordinates.length - 2, Math.floor(at * (coordinates.length - 1)));
      const t = at * (coordinates.length - 1) - i;
      return {
        longitude: r6(lerp(coordinates[i][0], coordinates[i + 1][0], t)),
        latitude: r6(lerp(coordinates[i][1], coordinates[i + 1][1], t)),
      };
    };
    const vigilances: TrajetVigilance[] = seed.vigilances.map((v) => ({ ...onLine(v.at), label: v.label, note: v.note }));
    const posts: TrajetPost[] = (seed.posts ?? []).map((v) => ({
      ...onLine(v.at), label: v.label, volunteersNeeded: v.volunteersNeeded, instruction: v.instruction,
    }));
    await repo.save(
      repo.create({
        name: seed.name, fromPlaceId: from.id, toPlaceId: to.id, status: seed.status, geometry, waypoints: null,
        steps: seed.steps, vigilances, posts, walkSpeedKmh: speed, marginMinutes: margin,
        distanceM: m.distanceM, walkMinutes: m.walkMinutes, durationMinutes: m.durationMinutes, notes: null,
      }),
    );
    created++;
  }
  return { created, skipped };
}

/** Exécution autonome (bases de preview, sans reset) : npm run seed:trajets */
async function main(): Promise<void> {
  const { default: dataSource } = await import('../typeorm.config');
  await dataSource.initialize();
  try {
    const r = await insertTrajetsDemo(dataSource);
    console.log(`Seed trajets termine (ajout idempotent, aucune purge, aucun ecrasement): ${r.created} crees, ${r.skipped} ignores ou deja presents.`);
  } finally {
    await dataSource.destroy();
  }
}

if (process.argv[1]?.endsWith('trajets-demo-seed.ts')) {
  main().catch((error) => {
    console.error('Echec du seed trajets:', error);
    process.exitCode = 1;
  });
}
