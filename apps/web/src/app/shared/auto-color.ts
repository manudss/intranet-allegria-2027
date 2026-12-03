/**
 * Couleurs automatiques stables dérivées d'une clé (id numérique ou texte).
 * Brique partagée : équipes, puces de filtre, badges... la teinte est
 * déterministe et identique sur tous les écrans. La rotation dorée (137,5°)
 * écarte au maximum les teintes de clés proches.
 */
export interface AutoColor {
  /** Couleur pleine (pastille, bordure, accent). */
  base: string;
  /** Fond léger pour cartes et chips. */
  soft: string;
  /** Texte lisible sur le fond soft. */
  onSoft: string;
}

const GOLDEN_ANGLE = 137.508;

export const NEUTRAL_COLOR: AutoColor = {
  base: 'hsl(0, 0%, 55%)',
  soft: 'hsl(0, 0%, 94%)',
  onSoft: 'hsl(0, 0%, 28%)',
};

/** Couleur dérivée d'un index entier (id d'équipe, de type...). */
export function autoColorFromIndex(index: number): AutoColor {
  if (!Number.isInteger(index) || index < 0) {
    return NEUTRAL_COLOR;
  }
  const hue = Math.round((index * GOLDEN_ANGLE) % 360);
  // Légère alternance de saturation pour distinguer des teintes proches.
  const saturation = 68 + (index % 3) * 8;
  return {
    base: `hsl(${hue}, ${saturation}%, 46%)`,
    soft: `hsl(${hue}, ${saturation}%, 93%)`,
    onSoft: `hsl(${hue}, ${Math.max(saturation - 15, 30)}%, 26%)`,
  };
}

/** Couleur dérivée d'une valeur texte (statut, libellé...) : hachage stable. */
export function autoColor(key: string): AutoColor {
  let hash = 0;
  for (const char of key) {
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  }
  return autoColorFromIndex(hash);
}
