import { describe, expect, it } from 'vitest';
import { isOrganizationPreview } from './volunteer-organization-preview.guard';

const api = 'https://al-pr96-api.onrender.com/api/health';

describe('Page fictive annuaire réservée à la preview', () => {
  it('autorise seulement l’association web/API de la même PR', () => {
    expect(isOrganizationPreview('https://al-pr96-web.onrender.com', api)).toBe(true);
    expect(isOrganizationPreview('https://al-pr95-web.onrender.com', api)).toBe(false);
    expect(isOrganizationPreview('http://al-pr96-web.onrender.com', api)).toBe(false);
    expect(isOrganizationPreview('https://alegria2027.fr', api)).toBe(false);
    expect(isOrganizationPreview('https://al-pr96-web.onrender.com', '/api/health')).toBe(false);
    expect(isOrganizationPreview('https://al-pr96-web.onrender.com', api + '?test=1')).toBe(false);
  });
});
