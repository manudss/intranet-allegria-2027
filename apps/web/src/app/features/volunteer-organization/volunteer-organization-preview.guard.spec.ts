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
  it('autorise seulement l’origine exacte compilée dans une image complète', () => {
    const url = 'https://al-pr97-full-123456-1.onrender.com';
    expect(isOrganizationPreview(url, '/api/health', url)).toBe(true);
    expect(isOrganizationPreview(url, '/api/health')).toBe(false);
    expect(
      isOrganizationPreview('https://al-pr97-full-123456-2.onrender.com', '/api/health', url),
    ).toBe(false);
    expect(
      isOrganizationPreview('https://al-pr95-full-123456-1.onrender.com', '/api/health', url),
    ).toBe(false);
    expect(isOrganizationPreview(url, api, url)).toBe(false);
    expect(isOrganizationPreview(url, '/api/health?fake=1', url)).toBe(false);
    expect(
      isOrganizationPreview(url + '.lookalike.invalid', '/api/health', url + '.lookalike.invalid'),
    ).toBe(false);
    expect(
      isOrganizationPreview('https://alegria2027.fr', '/api/health', 'https://alegria2027.fr'),
    ).toBe(false);
    expect(
      isOrganizationPreview('http://localhost:4200', '/api/health', 'http://localhost:4200'),
    ).toBe(false);
    expect(isOrganizationPreview('https://al-pr96-web.onrender.com', api, url)).toBe(false);
  });
  it('autorise la recette Better Auth de la même exécution uniquement avec son opt-in', () => {
    const url = 'https://al-pr97-api-123456.onrender.com';
    expect(isOrganizationPreview(url, '/api/health', url)).toBe(true);
    expect(isOrganizationPreview(url, '/api/health')).toBe(false);
    expect(isOrganizationPreview('https://al-pr97-api-123457.onrender.com', '/api/health', url)).toBe(false);
  });
});
