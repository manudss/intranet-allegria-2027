import { BeatitudeDay, CloudWord, PlanningAudience, PlanningDay } from '../models/content.models';

/**
 * Contenu éditorial du rassemblement autour du thème
 * « Heureux ceux qui choisissent la joie ».
 * Les textes des béatitudes et le planning reprennent le projet du rassemblement.
 */

/** Traductions du mot « joie » qui défilent dans l'accroche « Alegria, ça veut dire… ». */
export const joyTranslations: { word: string; lang: string }[] = [
  { word: 'joie.', lang: 'fr' },
  { word: 'joy.', lang: 'en' },
  { word: 'gioia.', lang: 'it' },
  { word: 'Freude.', lang: 'de' },
  { word: 'alegría.', lang: 'es' },
];

/** Une béatitude par journée du rassemblement. */
export const beatitudeDays: BeatitudeDay[] = [
  {
    id: 'jour-1',
    dayLabel: 'Jour 1 · dimanche 31 octobre',
    title: 'Heureux ceux qui vont puiser à la source de toute vie en Dieu',
    paragraphs: [
      'Comme la Samaritaine, viens puiser l’eau vive que Jésus te propose.',
      'Dans un cœur à cœur avec Lui, tu es invité à découvrir le secret de la vie chrétienne : la vie de Dieu en toi, dans la grâce du baptême.',
      'Offerte comme nourriture, laisse la Parole de Dieu te rejoindre au plus profond de toi.',
    ],
    joy: 'Dans la prière, tu trouveras la joie.',
    saintEtienne: 'Laisse-toi surprendre par Saint-Étienne, source de vies et d’inspiration !',
    image: 'assets/illustrations/veillee.svg',
    imageAlt: 'Illustration : des jeunes en cercle, une bougie à la main, autour d’un grand cierge',
    tone: 'amber',
  },
  {
    id: 'jour-2',
    dayLabel: 'Jour 2 · lundi 1er novembre',
    title:
      'Heureux ceux qui cultivent la fraternité et l’amitié dans le Seigneur, où chacun a sa place',
    paragraphs: [
      'À la suite de saint Paul, viens mélanger tes couleurs pour faire Église et former un seul Corps.',
      'Unique aux yeux de Dieu, prends ta place tel que tu es pour vivre la fraternité.',
      'Au cœur de temps d’échange de qualité, viens rencontrer l’autre avec ses différences pour grandir dans l’amitié.',
    ],
    joy: 'Dans le dialogue, tu trouveras la joie.',
    saintEtienne:
      'Laisse-toi surprendre par Saint-Étienne, lieu de fraternité et de diversité religieuse !',
    image: 'assets/illustrations/ateliers.svg',
    imageAlt:
      'Illustration : des jeunes peignent, jouent de la guitare et applaudissent autour d’une table de couleurs',
    tone: 'raspberry',
  },
  {
    id: 'jour-3',
    dayLabel: 'Jour 3 · mardi 2 novembre',
    title:
      'Heureux ceux qui choisissent la vie, cultivent l’espérance et prennent soin du monde dans lequel on vit',
    paragraphs: [
      'Dans un monde où les sollicitations sont multiples, connecte-toi à l’essentiel et choisis la vie.',
      'Avec le Christ, relève le défi de voir des signes d’espérance dans le monde d’aujourd’hui.',
      'Viens goûter la sobriété qui rend heureux et nous rapproche de la nature. Fais un pas de plus avec ceux qui changent de vie pour changer la vie.',
    ],
    joy: 'Dans l’espérance, tu trouveras la joie.',
    saintEtienne: 'Laisse-toi surprendre par Saint-Étienne, un lieu pour voir le monde autrement !',
    image: 'assets/illustrations/crets.svg',
    imageAlt:
      'Illustration : des jeunes avec sac à dos montent une colline vers les sapins, sous six soleils',
    tone: 'amber',
  },
  {
    id: 'jour-4',
    dayLabel: 'Jour 4 · mercredi 3 novembre',
    title: 'Heureux ceux qui goûtent la joie des béatitudes et la célèbrent avec les saints',
    paragraphs: [
      'Avec Jésus sur la montagne, viens découvrir la joie de cheminer avec les béatitudes comme boussole.',
      'Laisse-toi inspirer par la vie des saints d’hier et des témoins d’aujourd’hui.',
      'Célébrons tous ensemble ce Dieu qui nous appelle à plus de fraternité, plus de joie et plus de vie.',
    ],
    joy: 'Dans l’appel à être tous saints, tu trouveras la joie et l’allégresse.',
    saintEtienne: 'Laisse-toi surprendre par Saint-Étienne, celui qui a vu les cieux ouverts !',
    image: 'assets/illustrations/fete.svg',
    imageAlt:
      'Illustration : des jeunes dansent les bras levés sous un grand soleil, avec guirlandes et confettis',
    tone: 'raspberry',
  },
];

/** Légende des publics du planning. */
export const planningAudiences: { id: PlanningAudience; label: string; description: string }[] = [
  { id: 'TA', label: 'TA', description: 'Témoins Aujourd’hui, 12-15 ans' },
  { id: 'ES', label: 'ES', description: 'Équipes Espérance, 15-18 ans' },
  { id: 'Tous', label: 'Tous', description: 'Tout le rassemblement ensemble' },
];

/** Planning des quatre jours, par demi-journée et par public. */
export const planningDays: PlanningDay[] = [
  {
    id: 'dimanche',
    dayLabel: 'Dimanche 31 octobre',
    title: 'Aller puiser à la source',
    themes:
      'Se mettre en route avec Dieu, découvrir la Parole de Dieu, faire l’état des lieux de sa vie.',
    slots: [
      {
        when: 'Matin',
        items: [{ audience: 'Tous', label: 'Arrivée et installation des équipes' }],
      },
      {
        when: 'Après-midi',
        items: [
          { audience: 'Tous', label: 'Temps de lancement' },
          { audience: 'Tous', label: 'Eucharistie' },
        ],
      },
      { when: 'Soirée', items: [{ audience: 'Tous', label: 'Veillée festive' }] },
    ],
  },
  {
    id: 'lundi',
    dayLabel: 'Lundi 1er novembre',
    title: 'Vivre la fraternité',
    themes: 'Découvrir le chemin des Béatitudes, jouer en équipe, se découvrir membre de l’Église.',
    slots: [
      {
        when: 'Matin',
        items: [
          { audience: 'TA', label: 'Temps de la Parole, messe en paroisse' },
          { audience: 'ES', label: 'Temps de la Parole, messe dans une autre paroisse' },
        ],
      },
      {
        when: 'Après-midi',
        items: [
          { audience: 'TA', label: 'Jeu collaboratif dans la ville avec les ES' },
          { audience: 'ES', label: 'Jeu collaboratif dans la ville avec les TA' },
          { audience: 'Tous', label: 'Rassemblement au Musée de la Mine' },
        ],
      },
      { when: 'Soirée', items: [{ audience: 'Tous', label: 'Veillée spectacle' }] },
    ],
  },
  {
    id: 'mardi',
    dayLabel: 'Mardi 2 novembre',
    title: 'Rencontrer des témoins',
    themes:
      'Rencontrer des témoins qui vivent les Béatitudes dans notre monde, cultiver l’espérance, prendre soin du monde.',
    slots: [
      {
        when: 'Matin',
        items: [
          { audience: 'TA', label: 'Ateliers défis, actions et services, avec des témoins' },
          {
            audience: 'ES',
            label: 'Table ronde avec des témoins qui ont choisi la joie, et deux ateliers',
          },
        ],
      },
      {
        when: 'Après-midi',
        items: [
          { audience: 'TA', label: 'Grand jeu au Crêt des 6 soleils' },
          { audience: 'ES', label: 'Balade jusqu’au Crêt des 6 soleils' },
          { audience: 'Tous', label: 'Goûter au Crêt des 6 soleils, moments fraternels' },
        ],
      },
      {
        when: 'Soirée',
        items: [
          { audience: 'TA', label: 'Veillée spirituelle' },
          { audience: 'ES', label: 'Veillée spirituelle' },
        ],
      },
    ],
  },
  {
    id: 'mercredi',
    dayLabel: 'Mercredi 3 novembre',
    title: 'Célébrer la joie',
    themes: 'Relire, faire des choix, s’engager, vivre le projet « J’aime » et célébrer la joie.',
    slots: [
      {
        when: 'Matin',
        items: [
          { audience: 'Tous', label: 'Écriture des « J’aime »' },
          { audience: 'Tous', label: 'Eucharistie ouverte, avec des démarches de choix' },
          { audience: 'Tous', label: 'Clôture avec les mercis et l’envoi' },
        ],
      },
      {
        when: 'Midi',
        items: [{ audience: 'Tous', label: 'Repas d’au revoir et départ des équipes' }],
      },
    ],
  },
];

/**
 * Nuage de mots issu de la préparation du rassemblement.
 * `weight` donne la taille relative du mot (1 = taille de base).
 */
export const cloudWords: CloudWord[] = [
  ['Promesse prophétique', 2],
  ['Connecté à l’essentiel', 2],
  ['Mouvement', 2],
  ['Contemplatif', 2],
  ['Gratitude', 2],
  ['Invitation', 2],
  ['Source de vie', 3.5],
  ['Goûter', 2.4],
  ['Fraternités', 2.4],
  ['Relecture', 2],
  ['Recevoir et donner', 2.2],
  ['Saints', 2.2],
  ['Nature', 2.2],
  ['Témoins', 2],
  ['Choisir', 3.5],
  ['Sobriété', 4],
  ['Dynamisme', 3.5],
  ['Confiance', 2.2],
  ['Ouverture', 2],
  ['Élan', 3],
  ['Joie', 5],
  ['Choix', 5],
  ['Boussole', 3.5],
  ['Connecte', 2],
  ['Génération', 2],
  ['Réfléchir avant d’agir', 2.2],
  ['J’aime', 2.2],
  ['Partage', 3],
  ['Espérance', 6.4],
  ['Échange', 3],
  ['Audace', 2.4],
  ['Chercher', 2],
  ['Rencontre', 3],
  ['Vie', 3.5],
  ['Ensemble', 2.4],
  ['Liens', 2],
  ['Défi', 3],
  ['Saint-Étienne', 5],
  ['Sud', 2],
  ['Différence', 2.2],
  ['Personnel', 2],
  ['Alegria', 4],
  ['Fraternité', 4],
  ['Faire Église', 3],
  ['Faire corps', 2.2],
  ['Cultiver', 2.2],
  ['Cap', 2],
  ['Sainteté', 3],
  ['Pain et Eucharistie', 2.2],
  ['Diversité', 2.2],
  ['Authenticité', 2],
  ['Surprendre', 3],
  ['Être nourri', 2.2],
  ['Dialogue', 2.2],
  ['Diversité religieuse', 2],
  ['Liberté', 2],
  ['Témoignages', 2.2],
  ['Vibration du monde', 2.2],
  ['Définition du MEJ', 2],
  ['Le monde réel', 2],
].map(([word, weight]) => ({ word: word as string, weight: weight as number }));

/** Villes de départ dessinées sur la carte, avec leurs coordonnées dans le repère 600 × 600. */
export const mapCities: { name: string; x: number; y: number; labelX: number; labelY: number }[] = [
  { name: 'Lille', x: 357, y: 68, labelX: 368, labelY: 66 },
  { name: 'Brest', x: 60, y: 200, labelX: 40, labelY: 186 },
  { name: 'Nantes', x: 176, y: 269, labelX: 150, labelY: 256 },
  { name: 'Bordeaux', x: 215, y: 410, labelX: 140, labelY: 420 },
  { name: 'Toulouse', x: 294, y: 483, labelX: 236, labelY: 512 },
  { name: 'Marseille', x: 449, y: 500, labelX: 420, labelY: 536 },
  { name: 'Nice', x: 523, y: 477, labelX: 530, labelY: 502 },
  { name: 'Strasbourg', x: 542, y: 189, labelX: 500, labelY: 176 },
  { name: 'Paris', x: 330, y: 172, labelX: 290, labelY: 160 },
];

/** Coordonnées de Saint-Étienne sur la carte. */
export const mapDestination = { x: 410, y: 375 };

/** Date et heure de début du rassemblement, pour le compte à rebours. */
export const gatheringStart = new Date('2027-10-31T09:00:00+01:00');

/** Nombre de jours entiers (arrondi au supérieur) avant le début du rassemblement. */
export function daysUntilGathering(now: Date = new Date()): number {
  const diff = gatheringStart.getTime() - now.getTime();
  return Math.max(0, Math.ceil(diff / 86_400_000));
}
