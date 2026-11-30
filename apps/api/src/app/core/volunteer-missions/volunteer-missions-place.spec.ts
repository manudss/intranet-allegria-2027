import { ConflictException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { VolunteerMissionsService } from './volunteer-missions.service';

const NAMES: Record<number, string> = { 1: 'Gymnase', 2: 'Cour' };
function svc() {
  const s = Object.create(VolunteerMissionsService.prototype) as Record<string, unknown>;
  s.places = {
    resolveLocation: async (placeId: number | null, roomId: number | null) =>
      placeId == null ? { placeId: null, roomId: null, text: null } : { placeId, roomId, text: roomId ? `${NAMES[placeId]} · Salle ${roomId}` : NAMES[placeId] },
  };
  return (t: object, dto: object, creating = false) => (s as never as { applyPlace: (t: object, d: object, c: boolean) => Promise<void> }).applyPlace(t, dto, creating);
}

describe('applyPlace : jamais de remplacement silencieux du texte de lieu', () => {
  it('texte libre différent : 409 LOCATION_REPLACE qui nomme l\'ancien texte, rien modifié', async () => {
    const apply = svc();
    const target = { placeId: null, roomId: null, location: 'Porte Ouest' };
    const err = await apply(target, { placeId: 1 }).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ code: 'LOCATION_REPLACE', from: 'Porte Ouest', to: 'Gymnase' });
    expect(target).toEqual({ placeId: null, roomId: null, location: 'Porte Ouest' });
  });

  it('avec confirmation explicite : remplace', async () => {
    const target = { placeId: null, roomId: null, location: 'Porte Ouest' };
    await svc()(target, { placeId: 1, confirmReplaceLocation: true });
    expect(target).toEqual({ placeId: 1, roomId: null, location: 'Gymnase' });
  });

  it('déjà lié à un autre lieu : même exigence de confirmation (pas de réattachement destructif)', async () => {
    const target = { placeId: 2, roomId: null, location: 'Cour' };
    await expect(svc()(target, { placeId: 1 })).rejects.toBeInstanceOf(ConflictException);
    expect(target.placeId).toBe(2);
  });

  it('texte absent ou déjà identique : rattache sans confirmation', async () => {
    const a = { placeId: null, roomId: null, location: null as string | null };
    await svc()(a, { placeId: 1 });
    expect(a).toEqual({ placeId: 1, roomId: null, location: 'Gymnase' });
    const b = { placeId: null, roomId: null, location: 'Gymnase' };
    await svc()(b, { placeId: 1 });
    expect(b.placeId).toBe(1);
  });

  it('réattacher le même lieu sans roomId conserve la salle ; changer de lieu l\'efface ; roomId explicite gagne', async () => {
    const keep = { placeId: 1, roomId: 3, location: 'Gymnase · Salle 3' };
    await svc()(keep, { placeId: 1 });
    expect(keep).toEqual({ placeId: 1, roomId: 3, location: 'Gymnase · Salle 3' });
    const other = { placeId: 1, roomId: 3, location: 'Gymnase · Salle 3' };
    await svc()(other, { placeId: 2, confirmReplaceLocation: true });
    expect(other).toEqual({ placeId: 2, roomId: null, location: 'Cour' });
    const explicit = { placeId: 1, roomId: 3, location: 'Gymnase · Salle 3' };
    await svc()(explicit, { placeId: 1, roomId: 4, confirmReplaceLocation: true });
    expect(explicit).toEqual({ placeId: 1, roomId: 4, location: 'Gymnase · Salle 4' });
  });

  it('détacher (placeId null) garde le texte affiché comme texte libre ; création sans confirmation', async () => {
    const d = { placeId: 1, roomId: null, location: 'Gymnase' };
    await svc()(d, { placeId: null, roomId: null });
    expect(d).toEqual({ placeId: null, roomId: null, location: 'Gymnase' });
    const c = { placeId: null, roomId: null, location: 'Porte Ouest' };
    await svc()(c, { placeId: 1 }, true);
    expect(c.location).toBe('Gymnase');
  });
});
