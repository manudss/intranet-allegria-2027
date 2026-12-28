import { describe, expect, it } from 'vitest';
import { mailmanWriteRefused } from './mailing-lists.service';

describe('Ouverture de l ecriture Mailman', () => {
  const open = { ALEGRIA_MAILMAN_WRITE_ENABLED: 'true' };

  it('refuse sans le drapeau general', () => {
    expect(mailmanWriteRefused({}, 'preproduction')).toBe(true);
    expect(mailmanWriteRefused({ ALEGRIA_MAILMAN_WRITE_ENABLED: 'false' }, 'lab')).toBe(true);
  });

  it('refuse la production sans le second drapeau', () => {
    expect(mailmanWriteRefused(open, 'production')).toBe(true);
    expect(mailmanWriteRefused({ ...open, ALEGRIA_MAILMAN_PRODUCTION_WRITE: 'false' }, 'production')).toBe(true);
    expect(mailmanWriteRefused({ ...open, ALEGRIA_MAILMAN_PRODUCTION_WRITE: 'oui' }, 'production')).toBe(true);
  });

  it('accepte la production avec les deux drapeaux', () => {
    expect(mailmanWriteRefused({ ...open, ALEGRIA_MAILMAN_PRODUCTION_WRITE: 'true' }, 'production')).toBe(false);
  });

  it('accepte la recette et le banc avec le seul drapeau general', () => {
    for (const mode of ['preproduction', 'development', 'lab']) {
      expect(mailmanWriteRefused(open, mode)).toBe(false);
    }
  });
});
