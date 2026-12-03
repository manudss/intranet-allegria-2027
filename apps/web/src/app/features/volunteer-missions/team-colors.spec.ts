import { describe, expect, it } from 'vitest';
import { teamColor, teamColorCssVars, teamTypeColor } from './team-colors';

describe('teamColor', () => {
  it('retourne toujours la même couleur pour une même équipe', () => {
    expect(teamColor(7)).toEqual(teamColor(7));
  });

  it('distingue des équipes d\'ids proches', () => {
    const hues = new Set(
      Array.from({ length: 52 }, (_, index) => teamColor(index + 1).base),
    );
    expect(hues.size).toBe(52);
  });

  it('retourne une couleur neutre sans équipe (mission transversale)', () => {
    expect(teamColor(null).base).toBe('hsl(0, 0%, 55%)');
    expect(teamColor(undefined).base).toBe(teamColor(null).base);
  });

  it('une commission a une couleur stable, distincte de l\'équipe du même id', () => {
    expect(teamTypeColor(7)).toEqual(teamTypeColor(7));
    expect(teamTypeColor(7).base).not.toBe(teamColor(7).base);
    expect(teamTypeColor(null).base).toBe(teamColor(null).base);
  });

  it('expose des variables CSS prêtes à appliquer', () => {
    const vars = teamColorCssVars(12);
    expect(vars['--team-color']).toBe(teamColor(12).base);
    expect(vars['--team-color-soft']).toContain('93%');
    expect(vars['--team-color-on-soft']).toContain('26%');
  });
});
