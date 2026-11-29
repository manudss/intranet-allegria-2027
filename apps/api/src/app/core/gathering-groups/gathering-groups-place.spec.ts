import { ConflictException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { GatheringGroupsService } from './gathering-groups.service';

const places = {
  resolveLocation: async (placeId: number | null, roomId: number | null) =>
    placeId === null ? { placeId: null, roomId: null, text: null } : { placeId, roomId, text: roomId ? 'Gymnase · Salle A' : 'Gymnase' },
};
const apply = (t: any, dto: any, creating = false) =>
  (Object.assign(Object.create(GatheringGroupsService.prototype), { places }) as any).applyPlace(t, dto, creating);

describe('groupes : rattachement à un lieu (garde-fou des textes libres)', () => {
  it('texte libre différent : 409 LOCATION_REPLACE nommant l\'ancien texte, rien modifié', async () => {
    const t = { placeId: null, roomId: null, location: 'Porte Ouest' };
    const err = await apply(t, { placeId: 1 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect((err as ConflictException).getResponse()).toMatchObject({ code: 'LOCATION_REPLACE', from: 'Porte Ouest', to: 'Gymnase' });
    expect(t).toEqual({ placeId: null, roomId: null, location: 'Porte Ouest' });
  });
  it('avec confirmReplaceLocation : remplace', async () => {
    const t = { placeId: null, roomId: null, location: 'Porte Ouest' };
    await apply(t, { placeId: 1, confirmReplaceLocation: true });
    expect(t).toEqual({ placeId: 1, roomId: null, location: 'Gymnase' });
  });
  it('même texte, même lieu : pas de conflit ; salle conservée si le lieu ne change pas', async () => {
    const t = { placeId: 1, roomId: 5, location: 'Gymnase · Salle A' };
    await apply(t, { placeId: 1 });
    expect(t.roomId).toBe(5);
  });
  it('détacher : jamais de conflit, le texte reste', async () => {
    const t = { placeId: 1, roomId: null, location: 'Gymnase' };
    await apply(t, { placeId: null });
    expect(t).toEqual({ placeId: null, roomId: null, location: 'Gymnase' });
  });
  it('création : jamais de conflit', async () => {
    await expect(apply({ placeId: null, roomId: null, location: 'x' }, { placeId: 1 }, true)).resolves.toBeUndefined();
  });
});
