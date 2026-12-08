import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  RgpdAlert,
  RgpdAlertSeverity,
  RgpdAlertStatus,
  RgpdAuditAction,
  RgpdAuditEvent,
  RgpdDataCategory,
} from '../entities';
import { joinActor, toActor } from './rgpd-audit.service';
import { ListRgpdAlertsQueryDto, UpdateRgpdAlertDto } from './rgpd.types';

/** Règles d'alerte automatique du dispositif RGPD. */
export const RGPD_ALERT_RULES = {
  /** Export de données santé : toujours sensible. */
  SENSITIVE_EXPORT: 'SENSITIVE_EXPORT',
  /** Rafale de consultations de dossiers santé par un même utilisateur. */
  SENSITIVE_BURST: 'SENSITIVE_BURST',
  /** Accès à des données sensibles entre 23 h et 6 h (heure de Paris). */
  OFF_HOURS: 'OFF_HOURS',
} as const;

const BURST_THRESHOLD = 10;
const BURST_WINDOW_MINUTES = 10;
const BURST_DEDUPE_MINUTES = 60;
const OFF_HOURS_DEDUPE_HOURS = 12;

@Injectable()
export class RgpdAlertsService {
  private readonly logger = new Logger(RgpdAlertsService.name);

  constructor(
    @InjectRepository(RgpdAlert)
    private readonly alertsRepository: Repository<RgpdAlert>,
    @InjectRepository(RgpdAuditEvent)
    private readonly eventsRepository: Repository<RgpdAuditEvent>,
  ) {}

  /** Évalue les règles d'alerte après l'écriture d'un événement. N'interrompt jamais l'action d'origine. */
  async evaluateEvent(event: RgpdAuditEvent): Promise<void> {
    try {
      if (event.action === RgpdAuditAction.EXPORT && event.category === RgpdDataCategory.SANTE) {
        await this.createAlert({
          rule: RGPD_ALERT_RULES.SENSITIVE_EXPORT,
          severity: RgpdAlertSeverity.CRITICAL,
          message: 'Export de données santé',
          userId: event.userId,
          eventId: event.id,
        });
      }

      if (
        event.action === RgpdAuditAction.VIEW &&
        event.category === RgpdDataCategory.SANTE &&
        event.userId !== null
      ) {
        const since = new Date(event.createdAt.getTime() - BURST_WINDOW_MINUTES * 60 * 1000);
        const recentViews = await this.eventsRepository
          .createQueryBuilder('event')
          .where('event.user_id = :userId', { userId: event.userId })
          .andWhere('event.action = :action', { action: RgpdAuditAction.VIEW })
          .andWhere('event.category = :category', { category: RgpdDataCategory.SANTE })
          .andWhere('event.createdAt >= :since', { since })
          .getCount();
        if (recentViews >= BURST_THRESHOLD) {
          const alreadyOpen = await this.hasRecentAlert(
            RGPD_ALERT_RULES.SENSITIVE_BURST,
            event.userId,
            BURST_DEDUPE_MINUTES * 60 * 1000,
          );
          if (!alreadyOpen) {
            await this.createAlert({
              rule: RGPD_ALERT_RULES.SENSITIVE_BURST,
              severity: RgpdAlertSeverity.CRITICAL,
              message: `${recentViews} consultations de dossiers santé en ${BURST_WINDOW_MINUTES} minutes`,
              userId: event.userId,
              eventId: event.id,
            });
          }
        }
      }

      const isSensitiveRead =
        (event.action === RgpdAuditAction.VIEW || event.action === RgpdAuditAction.EXPORT) &&
        event.category !== RgpdDataCategory.AUTRE;
      if (isSensitiveRead && event.userId !== null && this.isOffHours(event.createdAt)) {
        const alreadyOpen = await this.hasRecentAlert(
          RGPD_ALERT_RULES.OFF_HOURS,
          event.userId,
          OFF_HOURS_DEDUPE_HOURS * 60 * 60 * 1000,
        );
        if (!alreadyOpen) {
          await this.createAlert({
            rule: RGPD_ALERT_RULES.OFF_HOURS,
            severity: RgpdAlertSeverity.WARNING,
            message: 'Accès à des données sensibles hors plage habituelle (23 h - 6 h)',
            userId: event.userId,
            eventId: event.id,
          });
        }
      }
    } catch (error) {
      // Une alerte ne doit jamais faire échouer l'écriture du journal, mais l'échec se voit dans les logs.
      this.logger.error(`Journal RGPD : évaluation des alertes impossible : ${(error as Error).message}`);
    }
  }

  async list(query: ListRgpdAlertsQueryDto) {
    const limit = Math.min(Math.max(Number(query.limit) || 50, 1), 200);
    const offset = Math.max(Number(query.offset) || 0, 0);
    const qb = joinActor(this.alertsRepository.createQueryBuilder('alert'), 'alert')
      .orderBy('alert.createdAt', 'DESC')
      .addOrderBy('alert.id', 'DESC');
    if (query.status) {
      qb.andWhere('alert.status = :status', { status: query.status });
    }
    const [items, total] = await qb.skip(offset).take(limit).getManyAndCount();
    return { items: items.map((alert) => ({ ...alert, user: toActor(alert.user) })), total, limit, offset };
  }

  async countOpen(): Promise<number> {
    return this.alertsRepository.count({ where: { status: RgpdAlertStatus.OPEN } });
  }

  async updateStatus(id: number, dto: UpdateRgpdAlertDto): Promise<RgpdAlert | null> {
    const alert = await this.alertsRepository.findOne({ where: { id } });
    if (!alert) return null;
    alert.status = dto.status;
    return this.alertsRepository.save(alert);
  }

  private async hasRecentAlert(rule: string, userId: number, windowMs: number): Promise<boolean> {
    const since = new Date(Date.now() - windowMs);
    const count = await this.alertsRepository
      .createQueryBuilder('alert')
      .where('alert.rule = :rule', { rule })
      .andWhere('alert.user_id = :userId', { userId })
      .andWhere('alert.createdAt >= :since', { since })
      .getCount();
    return count > 0;
  }

  private async createAlert(payload: {
    rule: string;
    severity: RgpdAlertSeverity;
    message: string;
    userId: number | null;
    eventId: number | null;
  }): Promise<void> {
    const alert = this.alertsRepository.create({
      rule: payload.rule,
      severity: payload.severity,
      message: payload.message.slice(0, 300),
      status: RgpdAlertStatus.OPEN,
      userId: payload.userId,
      eventId: payload.eventId,
    });
    await this.alertsRepository.save(alert);
  }

  /** Heure de Paris, quel que soit le fuseau du serveur. */
  private isOffHours(date: Date): boolean {
    const parisHour = Number(
      new Intl.DateTimeFormat('fr-FR', {
        timeZone: 'Europe/Paris',
        hour: 'numeric',
        hour12: false,
      }).format(date),
    );
    return parisHour >= 23 || parisHour < 6;
  }
}
