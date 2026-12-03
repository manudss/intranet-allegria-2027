/**
 * Couleurs stables et automatiques par équipe bénévole.
 * Chaque équipe reçoit une teinte déterministe dérivée de son id,
 * identique dans le sélecteur, la liste, le planning, la fiche et le mobile.
 * La rotation dorée (137,5°) écarte au maximum les teintes d'ids proches,
 * ce qui reste lisible avec 52 équipes.
 */
export interface TeamColor {
  /** Couleur pleine (pastille, bordure, accent). */
  base: string;
  /** Fond léger pour cartes et chips. */
  soft: string;
  /** Texte lisible sur le fond soft. */
  onSoft: string;
}

const GOLDEN_ANGLE = 137.508;

const NEUTRAL: TeamColor = {
  base: 'hsl(0, 0%, 55%)',
  soft: 'hsl(0, 0%, 94%)',
  onSoft: 'hsl(0, 0%, 28%)',
};

export function teamColor(teamId: number | null | undefined): TeamColor {
  if (teamId === null || teamId === undefined || !Number.isInteger(teamId) || teamId < 0) {
    return NEUTRAL;
  }

  const hue = Math.round((teamId * GOLDEN_ANGLE) % 360);
  // Légère alternance de saturation/luminosité pour distinguer des teintes proches.
  const saturation = 68 + (teamId % 3) * 8;

  return {
    base: `hsl(${hue}, ${saturation}%, 46%)`,
    soft: `hsl(${hue}, ${saturation}%, 93%)`,
    onSoft: `hsl(${hue}, ${Math.max(saturation - 15, 30)}%, 26%)`,
  };
}

export function teamColorCssVars(teamId: number | null | undefined): Record<string, string> {
  const color = teamColor(teamId);
  return {
    '--team-color': color.base,
    '--team-color-soft': color.soft,
    '--team-color-on-soft': color.onSoft,
  };
}
