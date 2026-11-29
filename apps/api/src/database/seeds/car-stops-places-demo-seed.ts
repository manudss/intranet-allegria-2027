import { DataSource } from 'typeorm';
import { GatheringCarStop, Place, PlaceRoom } from '../../app/core/entities';
import { PlaceKind } from '../../app/core/entities/place-kind.enum';
import { ProgramSequenceTrack } from '../../app/core/entities/program-sequence-track.enum';

/**
 * Lieux fictifs utilisés par les arrêts de car de la démo, et le texte d'arrêt de la seed qu'ils remplacent.
 * Le texte libre « Parking relais Nord » reste volontairement sans lieu : cas « arrêt non rattaché ».
 */
export const CAR_STOP_PLACES_DEMO = [
  { stopLabel: 'Gare routiere', name: 'Gare routière (exemple)', kind: PlaceKind.OTHER, room: null as string | null, latitude: 45.4434, longitude: 4.3977 },
  { stopLabel: 'Halle des sports', name: 'Halle des sports (exemple)', kind: PlaceKind.GATHERING, room: 'Hall principal', latitude: 45.4552, longitude: 4.4127 },
] as const;

/**
 * Rattache aux lieux du référentiel les arrêts de car de la seed. IDEMPOTENT et SANS ÉCRASEMENT :
 * un lieu ou une salle déjà présents (retrouvés par nom, insensible à la casse) sont conservés tels quels ;
 * seuls les arrêts de la seed encore sans lieu et au texte exact attendu sont rattachés. Les autres arrêts
 * (texte libre saisi, arrêt déjà rattaché) ne sont jamais touchés, aucune correspondance de texte approchée.
 */
export async function linkCarStopsToDemoPlaces(dataSource: DataSource): Promise<{ stopsLinked: number }> {
  const places = dataSource.getRepository(Place);
  const rooms = dataSource.getRepository(PlaceRoom);
  const stops = dataSource.getRepository(GatheringCarStop);
  let stopsLinked = 0;
  for (const seed of CAR_STOP_PLACES_DEMO) {
    const candidates = await stops
      .createQueryBuilder('s')
      .where('s.place_id IS NULL AND LOWER(s.label) = LOWER(:label)', { label: seed.stopLabel })
      .getMany();
    if (!candidates.length) continue;
    let place = await places.createQueryBuilder('p').where('LOWER(p.name) = LOWER(:n)', { n: seed.name }).getOne();
    if (!place) {
      place = await places.save(
        places.create({
          name: seed.name, kind: seed.kind, track: ProgramSequenceTrack.COMMON, address: null, postalCode: null,
          city: 'Saint-Étienne', country: 'France', latitude: seed.latitude, longitude: seed.longitude, isActive: true,
        }),
      );
    }
    let room: PlaceRoom | null = null;
    if (seed.room) {
      room = await rooms
        .createQueryBuilder('r')
        .where('r.place_id = :id AND LOWER(r.name) = LOWER(:n)', { id: place.id, n: seed.room })
        .getOne();
      if (!room) room = await rooms.save(rooms.create({ placeId: place.id, name: seed.room }));
    }
    for (const stop of candidates) {
      stop.placeId = place.id;
      stop.roomId = room?.id ?? null;
      stop.label = room ? `${place.name} · ${room.name}` : place.name;
      await stops.save(stop);
      stopsLinked++;
    }
  }
  return { stopsLinked };
}
