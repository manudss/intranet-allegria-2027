import { DataSource } from 'typeorm';
import { Place, PlaceRoom } from '../../app/core/entities';
import { PlaceKind } from '../../app/core/entities/place-kind.enum';
import { ProgramSequenceTrack } from '../../app/core/entities/program-sequence-track.enum';

/** Lieux et salles FICTIFS de démonstration (aucune adresse réelle ; points GPS approximatifs au niveau de la ville). */
export const PLACES_DEMO_SEED = [
  { name: 'Grande salle (exemple)', kind: PlaceKind.GATHERING, track: ProgramSequenceTrack.COMMON, address: "12 rue de l'Exemple", postalCode: '42000', city: 'Saint-Étienne', latitude: 45.4397, longitude: 4.3872, rooms: ['Salle A', 'Salle B'] },
  { name: 'Lycée piste TA (exemple)', kind: PlaceKind.SCHOOL, track: ProgramSequenceTrack.TA, address: null, postalCode: null, city: 'Saint-Étienne', latitude: 45.4521, longitude: 4.4011, rooms: ['Réfectoire'] },
  { name: 'Parc (exemple)', kind: PlaceKind.PARK, track: ProgramSequenceTrack.COMMON, address: null, postalCode: null, city: 'Saint-Étienne', latitude: null, longitude: null, rooms: [] },
  { name: 'Paroisse (exemple)', kind: PlaceKind.PARISH, track: ProgramSequenceTrack.COMMON, address: null, postalCode: null, city: null, latitude: null, longitude: null, rooms: [] },
] as const;

/**
 * Ajoute les lieux de démonstration. IDEMPOTENT, SANS PURGE, SANS ÉCRASEMENT : un lieu retrouvé par son nom
 * (insensible à la casse) est conservé tel quel, ses salles aussi ; seuls les éléments absents sont créés.
 * Ne rattache aucun objet existant : les textes de lieu déjà saisis restent « à rattacher ».
 */
export async function insertPlacesDemo(dataSource: DataSource): Promise<{ placesCreated: number; roomsCreated: number }> {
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
