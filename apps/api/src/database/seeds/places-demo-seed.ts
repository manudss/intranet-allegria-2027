import { DataSource } from 'typeorm';
import { Place, PlaceRoom } from '../../app/core/entities';
import { PlaceKind } from '../../app/core/entities/place-kind.enum';
import { ProgramSequenceTrack } from '../../app/core/entities/program-sequence-track.enum';

type DemoPlace = {
  name: string;
  kind: PlaceKind;
  track: ProgramSequenceTrack;
  address: string | null;
  postalCode: string | null;
  city: string | null;
  latitude: number | null;
  longitude: number | null;
  rooms: string[];
};

const C = ProgramSequenceTrack.COMMON;
const SE = 'Saint-Étienne';
const place = (
  name: string, kind: PlaceKind, track: ProgramSequenceTrack, address: string | null, postalCode: string | null,
  city: string | null, latitude: number | null, longitude: number | null, rooms: string[] = [],
): DemoPlace => ({ name, kind, track, address, postalCode, city, latitude, longitude, rooms });

/**
 * Référentiel des lieux et salles FICTIFS de démonstration : tous les lieux utilisés par les autres seeds
 * (programme, groupes de rassemblement, missions et créneaux bénévoles). Aucune adresse réelle ;
 * points GPS approximatifs au niveau de la ville. Les quatre premiers sont ceux de la première version
 * (leurs noms ne changent pas : le seed reste idempotent sur les bases de preview).
 */
export const PLACES_DEMO_SEED: readonly DemoPlace[] = [
  place('Grande salle (exemple)', PlaceKind.GATHERING, C, "12 rue de l'Exemple", '42000', SE, 45.4397, 4.3872, ['Salle A', 'Salle B', 'Salle 1', 'Salle 2']),
  place('Lycée branche TA (exemple)', PlaceKind.SCHOOL, ProgramSequenceTrack.TA, null, null, SE, 45.4521, 4.4011, ['Réfectoire', 'Cour']),
  place('Parc (exemple)', PlaceKind.PARK, C, null, null, SE, null, null),
  place('Paroisse (exemple)', PlaceKind.PARISH, C, null, null, null, null, null),
  place('Lycée branche ES (exemple)', PlaceKind.SCHOOL, ProgramSequenceTrack.ES, '4 allée de la Démo', '42100', SE, 45.4263, 4.4102),
  place('Restaurant scolaire (exemple)', PlaceKind.RESTAURATION, C, '8 rue des Tests', '42000', SE, 45.4418, 4.3955, ['Réfectoire A', 'Réfectoire B', 'Réfectoire C']),
  place('Salle des fêtes (exemple)', PlaceKind.GATHERING, C, '2 place de la Fête', '42000', SE, 45.4372, 4.3901),
  place('Parvis (exemple)', PlaceKind.OTHER, C, null, null, SE, 45.4399, 4.3869),
  place('Grand terrain (exemple)', PlaceKind.PARK, C, null, null, SE, 45.4611, 4.3792),
  place('Forêt (exemple)', PlaceKind.PARK, C, null, null, SE, 45.4705, 4.3688),
  place('Place du village (exemple)', PlaceKind.OTHER, C, null, null, SE, 45.4344, 4.3945),
  place('Halle (exemple)', PlaceKind.OTHER, C, null, null, SE, 45.4358, 4.3977),
  place('Gare routière (exemple)', PlaceKind.OTHER, C, "1 place de l'Arrivée", '42000', SE, 45.4468, 4.4031),
  place('Parking (exemple)', PlaceKind.OTHER, C, null, null, SE, 45.4382, 4.3834, ['Parking A', 'Parking B']),
  place("Centre d'animation (exemple)", PlaceKind.OTHER, C, '6 rue du Jeu', '42000', SE, 45.4421, 4.3899, ['Atelier 1', 'Atelier 2']),
  place('Halle des sports (exemple)', PlaceKind.OTHER, C, '20 avenue du Stade', '42000', SE, 45.4294, 4.3921),
  place('Paroisse Saint-Pierre (exemple)', PlaceKind.PARISH, ProgramSequenceTrack.TA, null, null, SE, 45.4341, 4.3871),
  place('Paroisse Notre-Dame (exemple)', PlaceKind.PARISH, ProgramSequenceTrack.TA, null, null, SE, 45.4402, 4.3922),
  place('Paroisse Saint-Jean (exemple)', PlaceKind.PARISH, ProgramSequenceTrack.TA, null, null, SE, 45.4455, 4.3844),
  place('Paroisse Sainte-Anne (exemple)', PlaceKind.PARISH, ProgramSequenceTrack.ES, null, null, SE, 45.4301, 4.3988),
  place('Paroisse Saint-Paul (exemple)', PlaceKind.PARISH, ProgramSequenceTrack.ES, null, null, SE, 45.4277, 4.4044),
];

/** Texte de lieu des autres seeds -> lieu (et salle) du référentiel. Sert de table de correspondance pour les seeds uniquement. */
export const PLACE_REFS: Readonly<Record<string, { place: string; room?: string }>> = {
  'Grande salle': { place: 'Grande salle (exemple)' },
  'Groupe TA': { place: 'Lycée branche TA (exemple)' },
  'Groupe ES': { place: 'Lycée branche ES (exemple)' },
  'Réfectoire A': { place: 'Restaurant scolaire (exemple)', room: 'Réfectoire A' },
  'Réfectoire B': { place: 'Restaurant scolaire (exemple)', room: 'Réfectoire B' },
  'Réfectoire C': { place: 'Restaurant scolaire (exemple)', room: 'Réfectoire C' },
  'Refectoire A': { place: 'Restaurant scolaire (exemple)', room: 'Réfectoire A' },
  'Refectoire B': { place: 'Restaurant scolaire (exemple)', room: 'Réfectoire B' },
  'Refectoire C': { place: 'Restaurant scolaire (exemple)', room: 'Réfectoire C' },
  'Salle des fêtes': { place: 'Salle des fêtes (exemple)' },
  Parvis: { place: 'Parvis (exemple)' },
  Cour: { place: 'Lycée branche TA (exemple)', room: 'Cour' },
  'Grand terrain': { place: 'Grand terrain (exemple)' },
  Foret: { place: 'Forêt (exemple)' },
  'Place du village': { place: 'Place du village (exemple)' },
  Halle: { place: 'Halle (exemple)' },
  Gare: { place: 'Gare routière (exemple)' },
  'Gare routiere': { place: 'Gare routière (exemple)' },
  'Halle des sports': { place: 'Halle des sports (exemple)' },
  'Parking A': { place: 'Parking (exemple)', room: 'Parking A' },
  'Parking B': { place: 'Parking (exemple)', room: 'Parking B' },
  'Salle 1': { place: "Centre d'animation (exemple)", room: 'Atelier 1' },
  'Salle 2': { place: "Centre d'animation (exemple)", room: 'Atelier 2' },
  'Saint-Pierre': { place: 'Paroisse Saint-Pierre (exemple)' },
  'Notre-Dame': { place: 'Paroisse Notre-Dame (exemple)' },
  'Saint-Jean': { place: 'Paroisse Saint-Jean (exemple)' },
  'Sainte-Anne': { place: 'Paroisse Sainte-Anne (exemple)' },
  'Saint-Paul': { place: 'Paroisse Saint-Paul (exemple)' },
};

export interface ResolvedPlaceRef {
  placeId: number;
  roomId: number | null;
  /** « Lieu » ou « Lieu · Salle » : texte de lieu cohérent avec le lien structuré. */
  label: string;
}

/** Index des lieux déjà en base, pour que les autres seeds posent place_id / room_id au lieu d'un texte libre. */
export interface PlaceIndex {
  /** Résout un texte de lieu de seed ; null si inconnu (le seed garde alors le texte libre). */
  resolve(ref: string): ResolvedPlaceRef | null;
  /** Lieu (avec sa 1re salle éventuelle absente) par son nom exact du référentiel. */
  byName(name: string, room?: string): ResolvedPlaceRef | null;
}

export async function loadPlaceIndex(dataSource: Pick<DataSource, 'getRepository'>): Promise<PlaceIndex> {
  const places = await dataSource.getRepository(Place).find();
  const rooms = await dataSource.getRepository(PlaceRoom).find();
  const placeByName = new Map(places.map((p) => [p.name.toLowerCase(), p]));
  const byName = (name: string, room?: string): ResolvedPlaceRef | null => {
    const p = placeByName.get(name.toLowerCase());
    if (!p) return null;
    if (!room) return { placeId: p.id, roomId: null, label: p.name };
    const r = rooms.find((x) => x.placeId === p.id && x.name.toLowerCase() === room.toLowerCase());
    return r ? { placeId: p.id, roomId: r.id, label: `${p.name} · ${r.name}` } : null;
  };
  return {
    byName,
    resolve: (ref) => {
      const entry = PLACE_REFS[ref];
      return entry ? byName(entry.place, entry.room) : null;
    },
  };
}

/**
 * Ajoute les lieux de démonstration. IDEMPOTENT, SANS PURGE, SANS ÉCRASEMENT : un lieu retrouvé par son nom
 * (insensible à la casse) est conservé tel quel, ses salles aussi ; seuls les éléments absents sont créés.
 * Ne rattache aucun objet existant : les textes de lieu déjà saisis restent « à rattacher ».
 */
export async function insertPlacesDemo(dataSource: Pick<DataSource, 'getRepository'>): Promise<{ placesCreated: number; roomsCreated: number }> {
  const places = dataSource.getRepository(Place);
  const rooms = dataSource.getRepository(PlaceRoom);
  let placesCreated = 0;
  let roomsCreated = 0;
  for (const seed of PLACES_DEMO_SEED) {
    let place = await places
      .createQueryBuilder('p')
      .where('LOWER(p.name) = LOWER(:name)', { name: seed.name })
      .getOne();
    if (!place) {
      place = await places.save(
        places.create({
          name: seed.name, kind: seed.kind, track: seed.track, address: seed.address, postalCode: seed.postalCode,
          city: seed.city, country: 'France', latitude: seed.latitude, longitude: seed.longitude, isActive: true,
        }),
      );
      placesCreated++;
    }
    for (const roomName of seed.rooms) {
      const exists = await rooms
        .createQueryBuilder('r')
        .where('r.place_id = :id AND LOWER(r.name) = LOWER(:n)', { id: place.id, n: roomName })
        .getCount();
      if (!exists) {
        await rooms.save(rooms.create({ placeId: place.id, name: roomName }));
        roomsCreated++;
      }
    }
  }
  return { placesCreated, roomsCreated };
}

/** Exécution autonome (bases de preview, sans reset) : npm run seed:places */
async function main(): Promise<void> {
  const { default: dataSource } = await import('../typeorm.config');
  await dataSource.initialize();
  try {
    const r = await insertPlacesDemo(dataSource);
    console.log(`Seed lieux termine (ajout idempotent, aucune purge, aucun ecrasement): ${r.placesCreated} lieux, ${r.roomsCreated} salles crees.`);
  } finally {
    await dataSource.destroy();
  }
}

if (process.argv[1]?.endsWith('places-demo-seed.ts')) {
  main().catch((error) => {
    console.error('Echec du seed lieux:', error);
    process.exitCode = 1;
  });
}
