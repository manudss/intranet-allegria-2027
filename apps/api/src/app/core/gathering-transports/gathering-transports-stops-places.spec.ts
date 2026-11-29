import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { PlacesService } from '../places/places.service';
import { GatheringTransportsService } from './gathering-transports.service';

/** PlacesService réel, dépôts simulés : la salle doit appartenir au lieu (contrôle serveur). */
const realPlaces = () => {
  const places = { findOne: vi.fn(async ({ where }: any) => (where.id === 1 ? { id: 1, name: 'Gare routière' } : null)) };
  const rooms = {
    findOne: vi.fn(async ({ where }: any) =>
      where.id === 10 ? { id: 10, placeId: 1, name: 'Hall' } : where.id === 20 ? { id: 20, placeId: 2, name: 'Salle X' } : null,
    ),
  };
  return new PlacesService(places as never, rooms as never, {} as never, {} as never, {} as never);
};

const build = () => {
  const car = { id: 100, name: 'Car A', capacity: 50, serviceDates: [], notes: null, stops: [], assignments: [], persons: [] };
  const stopsRepo = {
    delete: vi.fn(async () => ({})),
    create: vi.fn((d: any) => ({ ...d })),
    save: vi.fn(async (d: any) => d),
  };
  const service = new GatheringTransportsService(
    { findOne: vi.fn(async () => car), find: vi.fn(async () => [car]) } as never,
    stopsRepo as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never,
    realPlaces(),
  );
  vi.spyOn(service as any, 'carView').mockResolvedValue({ id: 100 });
  vi.spyOn(service as any, 'findCar').mockResolvedValue(car);
  return { service, stopsRepo };
};
const saved = (r: ReturnType<typeof build>) => r.stopsRepo.save.mock.calls[0][0];

describe('arrêts de car rattachés aux lieux', () => {
  it('lieu seul : texte dérivé du lieu, salle vide', async () => {
    const b = build();
    await b.service.setStops(100, [{ placeId: 1, time: '14:30' }]);
    expect(saved(b)).toEqual([expect.objectContaining({ label: 'Gare routière', placeId: 1, roomId: null, time: '14:30', orderIndex: 0 })]);
  });
  it('lieu + salle : « Lieu · Salle », le texte envoyé est ignoré', async () => {
    const b = build();
    await b.service.setStops(100, [{ label: 'autre', placeId: 1, roomId: 10 }]);
    expect(saved(b)[0]).toMatchObject({ label: 'Gare routière · Hall', placeId: 1, roomId: 10 });
  });
  it('refuse salle d\'un autre lieu, salle sans lieu, lieu inconnu : rien n\'est supprimé', async () => {
    for (const stop of [{ placeId: 1, roomId: 20 }, { roomId: 10 }, { placeId: 99 }]) {
      const b = build();
      await expect(b.service.setStops(100, [{ label: 'ok' }, stop])).rejects.toBeInstanceOf(BadRequestException);
      expect(b.stopsRepo.delete).not.toHaveBeenCalled();
    }
  });
  it('texte libre : conservé tel quel, jamais rattaché automatiquement, même s\'il ressemble à un lieu', async () => {
    const b = build();
    await b.service.setStops(100, [{ label: '  Gare routière ', time: null }]);
    expect(saved(b)[0]).toMatchObject({ label: 'Gare routière', placeId: null, roomId: null });
  });
  it('sans texte ni lieu : refusé', async () => {
    const b = build();
    await expect(b.service.setStops(100, [{ label: '  ' }])).rejects.toBeInstanceOf(BadRequestException);
  });
});
