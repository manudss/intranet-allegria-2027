import {
  beatitudeDays,
  cloudWords,
  daysUntilGathering,
  joyTranslations,
  planningAudiences,
  planningDays,
} from './rassemblement.content';

describe('Contenu du rassemblement', () => {
  it('présente une béatitude par journée, chacune avec sa promesse de joie', () => {
    expect(beatitudeDays).toHaveLength(4);
    for (const day of beatitudeDays) {
      expect(day.title.startsWith('Heureux ceux qui')).toBe(true);
      expect(day.paragraphs).toHaveLength(3);
      expect(day.joy).toContain('tu trouveras la joie');
      expect(day.saintEtienne.startsWith('Laisse-toi surprendre par Saint-Étienne')).toBe(true);
      expect(day.imageAlt.length).toBeGreaterThan(10);
    }
  });

  it('décrit les quatre jours du planning avec des publics connus', () => {
    const known = planningAudiences.map((audience) => audience.id);
    expect(planningDays.map((day) => day.dayLabel)).toEqual([
      'Dimanche 31 octobre',
      'Lundi 1er novembre',
      'Mardi 2 novembre',
      'Mercredi 3 novembre',
    ]);
    for (const day of planningDays) {
      expect(day.slots.length).toBeGreaterThan(0);
      for (const item of day.slots.flatMap((slot) => slot.items)) {
        expect(known).toContain(item.audience);
      }
    }
  });

  it('met l’espérance au centre du nuage de mots', () => {
    const heaviest = [...cloudWords].sort((a, b) => b.weight - a.weight)[0];
    expect(heaviest.word).toBe('Espérance');
    expect(new Set(cloudWords.map((w) => w.word)).size).toBe(cloudWords.length);
  });

  it('commence les traductions de « joie » par le français', () => {
    expect(joyTranslations[0]).toEqual({ word: 'joie.', lang: 'fr' });
    expect(joyTranslations.map((t) => t.lang)).toContain('es');
  });

  it('compte les jours restants avant le rassemblement sans descendre sous zéro', () => {
    expect(daysUntilGathering(new Date('2027-10-30T09:00:00+01:00'))).toBe(1);
    expect(daysUntilGathering(new Date('2027-10-01T08:00:00Z'))).toBe(30);
    expect(daysUntilGathering(new Date('2027-12-01T00:00:00+01:00'))).toBe(0);
  });
});
