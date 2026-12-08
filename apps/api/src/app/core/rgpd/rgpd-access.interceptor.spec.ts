import { describe, expect, it } from 'vitest';
import { RgpdAuditAction, RgpdDataCategory } from '../entities';
import { RgpdAccessInterceptor } from './rgpd-access.interceptor';

const interceptor = new RgpdAccessInterceptor({} as never, {} as never);

describe('RgpdAccessInterceptor.matchTarget', () => {
  it('journalise la fiche santé des participants', () => {
    expect(interceptor.matchTarget('/api/participants/12/health')).toMatchObject({
      action: RgpdAuditAction.VIEW,
      category: RgpdDataCategory.SANTE,
      entityType: 'participant_health',
      entityId: 12,
    });
  });

  it('journalise la santé des jeunes inscrits par les familles (fiche, PDF, notes)', () => {
    const fiche = interceptor.matchTarget('/api/family-health/fam-1/youths/y-7');
    expect(fiche).toMatchObject({ category: RgpdDataCategory.SANTE, action: RgpdAuditAction.VIEW, entityId: null });
    expect(fiche?.detail).toContain('réf. y-7');
    expect(interceptor.matchTarget('/family-health/fam-1/youths/y-7/pdf')?.detail).toContain('PDF');
    expect(interceptor.matchTarget('/family-health/fam-1/youths/y-7/notes')).toMatchObject({
      category: RgpdDataCategory.SANTE,
    });
  });

  it('journalise les dossiers et pièces des inscriptions de familles', () => {
    expect(interceptor.matchTarget('/family-registrations/f1/youths/y1')).toMatchObject({
      category: RgpdDataCategory.PARTICIPANTS,
      entityType: 'family_youth_registration',
    });
    expect(interceptor.matchTarget('/family-registrations/f1/youths/y1/documents/d1')?.detail).toContain('pièce');
  });

  it('classe les exports par catégorie de données, pas en « autre »', () => {
    expect(interceptor.matchTarget('/family-registrations/export')).toMatchObject({
      action: RgpdAuditAction.EXPORT,
      category: RgpdDataCategory.PARTICIPANTS,
    });
    expect(interceptor.matchTarget('/operational-dashboard/exports/confirmed-assignments')).toMatchObject({
      action: RgpdAuditAction.EXPORT,
      category: RgpdDataCategory.BENEVOLES,
    });
  });

  it('ignore les routes du journal, de connexion et publiques', () => {
    expect(interceptor.matchTarget('/api/rgpd/events')).toBeNull();
    expect(interceptor.matchTarget('/auth/login')).toBeNull();
    expect(interceptor.matchTarget('/public/family-space/youths/1/health')).toBeNull();
    expect(interceptor.matchTarget('/participants')).toBeNull();
  });
});
