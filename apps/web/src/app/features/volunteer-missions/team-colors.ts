import { AutoColor, autoColor, autoColorFromIndex, NEUTRAL_COLOR } from '../../shared/auto-color';

/**
 * Couleurs stables et automatiques par équipe bénévole.
 * Chaque équipe reçoit une teinte déterministe dérivée de son id,
 * identique dans le sélecteur, la liste, le planning, la fiche et le mobile.
 * Le calcul est la brique partagée shared/auto-color (rotation dorée).
 */
export type TeamColor = AutoColor;

export function teamColor(teamId: number | null | undefined): TeamColor {
  if (teamId === null || teamId === undefined) {
    return NEUTRAL_COLOR;
  }
  return autoColorFromIndex(teamId);
}

/**
 * Couleur stable par commission (type d'équipe), partagée entre les filtres,
 * la liste, le planning, le kanban, le sélecteur d'équipes et les fiches.
 * Clé préfixée pour ne pas entrer en collision avec l'id d'équipe du même nombre.
 */
export function teamTypeColor(typeId: number | null | undefined): TeamColor {
  if (typeId === null || typeId === undefined) {
    return NEUTRAL_COLOR;
  }
  return autoColor(`type:${typeId}`);
}

export function teamColorCssVars(teamId: number | null | undefined): Record<string, string> {
  const color = teamColor(teamId);
  return {
    '--team-color': color.base,
    '--team-color-soft': color.soft,
    '--team-color-on-soft': color.onSoft,
  };
}
