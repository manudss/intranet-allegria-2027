import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { PlacesService } from './places.service';
import { VolunteerMissionsService } from '../volunteer-missions/volunteer-missions.service';

/** PlacesService réel, dépôts simulés : la salle doit appartenir au lieu (contrôle serveur). */
function realPlaces() {
  const places = { findOne: vi.fn(async ({ where }: any) => (where.id === 1 ? { id: 1, name: 'Gymnase Test' } : null)) };
  const rooms = {
    findOne: vi.fn(async ({ where }: any) =>
      where.id === 10 ? { id: 10, placeId: 1, name: 'Salle A' } : where.id === 20 ? { id: 20, placeId: 2, name: 'Salle X' } : null,
    ),
  };
  return new PlacesService(places as never, rooms as never, {} as never, {} as never, {} as never);
}
const make = () => new VolunteerMissionsService({} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, realPlaces());
const apply = (s: VolunteerMissionsService, t: any, dto: any, creating: boolean) => (s as any).applyPlace(t, dto, creating);

describe('rattachement lieu/salle (missions, créneaux, groupes)', () => {
  it('lieu seul : texte = nom du lieu', async () => {
    const t = { placeId: null, roomId: null, location: null };
    await apply(make(), t, { placeId: 1 }, true);
    expect(t).toEqual({ placeId: 1, roomId: null, location: 'Gymnase Test' });
  });
  it('lieu + salle : texte « Lieu · Salle »', async () => {
    const t = { placeId: null, roomId: null, location: null };
    await apply(make(), t, { placeId: 1, roomId: 10 }, true);
    expect(t.location).toBe('Gymnase Test · Salle A');
  });
  it('refuse une salle d\'un autre lieu et une salle sans lieu', async () => {
    await expect(apply(make(), { placeId: null, roomId: null, location: null }, { placeId: 1, roomId: 20 }, true)).rejects.toBeInstanceOf(BadRequestException);
    await expect(apply(make(), { placeId: null, roomId: null, location: null }, { roomId: 10 }, true)).rejects.toBeInstanceOf(BadRequestException);
  });
  it('même lieu sans préciser la salle : la salle est conservée', async () => {
    const t = { placeId: 1, roomId: 10, location: 'Gymnase Test · Salle A' };
    await apply(make(), t, { placeId: 1 }, false);
    expect(t).toEqual({ placeId: 1, roomId: 10, location: 'Gymnase Test · Salle A' });
  });
  it('texte libre non rattaché : jamais modifié ni associé automatiquement', async () => {
    const t = { placeId: null, roomId: null, location: 'Porte Ouest' };
    await apply(make(), t, { location: 'Autre texte' }, false);
    expect(t).toEqual({ placeId: null, roomId: null, location: 'Porte Ouest' });
  });
  it('texte modifié à la main sur un objet rattaché : détache le lieu', async () => {
    const t = { placeId: 1, roomId: null, location: 'Autre' };
    await apply(make(), t, { location: 'Autre' }, false);
    expect(t.placeId).toBeNull();
  });
});
