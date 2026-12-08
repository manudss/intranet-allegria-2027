import { describe, expect, it, vi } from 'vitest';
import {
  RgpdAlertSeverity,
  RgpdAlertStatus,
  RgpdAuditAction,
  RgpdAuditEvent,
  RgpdDataCategory,
} from '../entities';
import { RGPD_ALERT_RULES, RgpdAlertsService } from './rgpd-alerts.service';

function buildServices(options: { viewCount?: number; recentAlerts?: number }) {
  const alertsQb = {
    where: vi.fn().mockReturnThis(),
    andWhere: vi.fn().mockReturnThis(),
    getCount: vi.fn().mockResolvedValue(options.recentAlerts ?? 0),
  };
  const eventsQb = {
    where: vi.fn().mockReturnThis(),
    andWhere: vi.fn().mockReturnThis(),
    getCount: vi.fn().mockResolvedValue(options.viewCount ?? 0),
  };
  const alertsRepository = {
    create: vi.fn((payload) => payload),
    save: vi.fn(async (payload) => ({ id: 1, ...payload })),
    createQueryBuilder: vi.fn(() => alertsQb),
  };
  const eventsRepository = {
    createQueryBuilder: vi.fn(() => eventsQb),
  };
  const service = new RgpdAlertsService(alertsRepository as never, eventsRepository as never);
  return { service, alertsRepository, eventsQb };
}

function event(partial: Partial<RgpdAuditEvent>): RgpdAuditEvent {
  return {
    id: 1,
    userId: 7,
    action: RgpdAuditAction.VIEW,
    category: RgpdDataCategory.SANTE,
    entityType: 'participant_health',
    entityId: 42,
    detail: 'Vue détaillée',
    createdAt: new Date('2027-07-20T14:00:00+02:00'),
    user: null,
    ...partial,
  } as RgpdAuditEvent;
}

describe('RgpdAlertsService', () => {
  it("crée une alerte critique sur export de données santé", async () => {
    const { service, alertsRepository } = buildServices({});
    await service.evaluateEvent(
      event({ action: RgpdAuditAction.EXPORT, category: RgpdDataCategory.SANTE }),
    );
    expect(alertsRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        rule: RGPD_ALERT_RULES.SENSITIVE_EXPORT,
        severity: RgpdAlertSeverity.CRITICAL,
        status: RgpdAlertStatus.OPEN,
      }),
    );
  });

  it("n'alerte pas sur un export de données ordinaires", async () => {
    const { service, alertsRepository } = buildServices({});
    await service.evaluateEvent(
      event({ action: RgpdAuditAction.EXPORT, category: RgpdDataCategory.AUTRE }),
    );
    expect(alertsRepository.save).not.toHaveBeenCalled();
  });

  it('crée une alerte après une rafale de consultations santé', async () => {
    const { service, alertsRepository } = buildServices({ viewCount: 11 });
    await service.evaluateEvent(event({}));
    expect(alertsRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({ rule: RGPD_ALERT_RULES.SENSITIVE_BURST }),
    );
  });

  it('ne duplique pas une alerte de rafale déjà ouverte récemment', async () => {
    const { service, alertsRepository } = buildServices({ viewCount: 11, recentAlerts: 1 });
    await service.evaluateEvent(event({}));
    expect(alertsRepository.save).not.toHaveBeenCalled();
  });

  it('ignore une modification ordinaire', async () => {
    const { service, alertsRepository } = buildServices({});
    await service.evaluateEvent(
      event({ action: RgpdAuditAction.UPDATE, category: RgpdDataCategory.PARTICIPANTS }),
    );
    expect(alertsRepository.save).not.toHaveBeenCalled();
  });
});
