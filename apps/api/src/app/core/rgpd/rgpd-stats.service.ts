import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RgpdAlertStatus, RgpdAuditAction, RgpdAuditEvent, RgpdDataCategory } from '../entities';
import { RgpdAlertsService } from './rgpd-alerts.service';
import { RgpdStatsWindowQueryDto } from './rgpd.types';

const DAY_MS = 24 * 60 * 60 * 1000;
const HEATMAP_DAYS = 371; // 53 semaines, comme le graphe de contributions GitHub

@Injectable()
export class RgpdStatsService {
  constructor(
    @InjectRepository(RgpdAuditEvent)
    private readonly eventsRepository: Repository<RgpdAuditEvent>,
    private readonly alertsService: RgpdAlertsService,
  ) {}

  /** Chiffres clés des 7 derniers jours (avec comparaison aux 7 jours précédents). */
  async summary() {
    const now = Date.now();
    const currentFrom = new Date(now - 7 * DAY_MS);
    const previousFrom = new Date(now - 14 * DAY_MS);

    const count = (from: Date, to: Date | null, where: string, params: Record<string, unknown>) => {
      const qb = this.eventsRepository
        .createQueryBuilder('event')
        .where('event.createdAt >= :from', { from })
        .andWhere(where, params);
      if (to) qb.andWhere('event.createdAt < :to', { to });
      return qb.getCount();
    };

    const modificationsWhere = 'event.action IN (:...actions)';
    const modificationActions = [
      RgpdAuditAction.CREATE,
      RgpdAuditAction.UPDATE,
      RgpdAuditAction.DELETE,
    ];
    const sensitiveWhere =
      "event.action = 'VIEW' AND event.category != 'AUTRE'";

    const [modifications, modificationsPrevious, sensitiveAccess, exports, openAlerts] =
      await Promise.all([
        count(currentFrom, null, modificationsWhere, { actions: modificationActions }),
        count(previousFrom, currentFrom, modificationsWhere, { actions: modificationActions }),
        count(currentFrom, null, sensitiveWhere, {}),
        count(currentFrom, null, 'event.action = :action', { action: RgpdAuditAction.EXPORT }),
        this.alertsService.countOpen(),
      ]);

    const sensitiveByCategory = await this.eventsRepository
      .createQueryBuilder('event')
      .select('event.category', 'category')
      .addSelect('COUNT(*)', 'count')
      .where('event.createdAt >= :from', { from: currentFrom })
      .andWhere(sensitiveWhere)
      .groupBy('event.category')
      .getRawMany<{ category: RgpdDataCategory; count: string }>();

    return {
      modifications,
      modificationsPrevious,
      sensitiveAccess,
      exports,
      openAlerts,
      sensitiveByCategory: sensitiveByCategory.map((row) => ({
        category: row.category,
        count: Number(row.count),
      })),
    };
  }

  /** Événements par jour sur la fenêtre demandée (défaut : 30 derniers jours). */
  async byDay(query: RgpdStatsWindowQueryDto) {
    const { from, to } = this.resolveWindow(query, 30);
    const rows = await this.eventsRepository
      .createQueryBuilder('event')
      .select("to_char(date_trunc('day', event.createdAt), 'YYYY-MM-DD')", 'day')
      .addSelect('COUNT(*)', 'total')
      .addSelect(
        `COUNT(*) FILTER (WHERE event.action IN ('CREATE','UPDATE','DELETE'))`,
        'modifications',
      )
      .addSelect(`COUNT(*) FILTER (WHERE event.action = 'VIEW' AND event.category != 'AUTRE')`, 'sensitiveViews')
      .addSelect(`COUNT(*) FILTER (WHERE event.action = 'EXPORT')`, 'exports')
      .where('event.createdAt >= :from', { from })
      .andWhere('event.createdAt < :to', { to })
      .groupBy('day')
      .orderBy('day', 'ASC')
      .getRawMany<{ day: string; total: string; modifications: string; sensitiveViews: string; exports: string }>();

    return {
      from: from.toISOString(),
      to: to.toISOString(),
      days: rows.map((row) => ({
        day: row.day,
        total: Number(row.total),
        modifications: Number(row.modifications),
        sensitiveViews: Number(row.sensitiveViews),
        exports: Number(row.exports),
      })),
    };
  }

  /** Activité quotidienne sur 12 mois pour la heatmap façon GitHub. */
  async heatmap() {
    const from = new Date(Date.now() - HEATMAP_DAYS * DAY_MS);
    const rows = await this.eventsRepository
      .createQueryBuilder('event')
      .select("to_char(date_trunc('day', event.createdAt), 'YYYY-MM-DD')", 'day')
      .addSelect('COUNT(*)', 'count')
      .where('event.createdAt >= :from', { from })
      .groupBy('day')
      .getRawMany<{ day: string; count: string }>();
    return { days: rows.map((row) => ({ day: row.day, count: Number(row.count) })) };
  }

  /** Répartition par type d'événement et par catégorie de données sur la fenêtre. */
  async distribution(query: RgpdStatsWindowQueryDto) {
    const { from, to } = this.resolveWindow(query, 30);
    const group = (column: 'action' | 'category') =>
      this.eventsRepository
        .createQueryBuilder('event')
        .select(`event.${column}`, 'key')
        .addSelect('COUNT(*)', 'count')
        .where('event.createdAt >= :from', { from })
        .andWhere('event.createdAt < :to', { to })
        .groupBy(`event.${column}`)
        .getRawMany<{ key: string; count: string }>();

    const [byAction, byCategory] = await Promise.all([group('action'), group('category')]);
    return {
      from: from.toISOString(),
      to: to.toISOString(),
      byAction: byAction.map((row) => ({ action: row.key, count: Number(row.count) })),
      byCategory: byCategory.map((row) => ({ category: row.key, count: Number(row.count) })),
    };
  }

  private resolveWindow(query: RgpdStatsWindowQueryDto, defaultDays: number): { from: Date; to: Date } {
    const to = query.to?.trim() ? this.parseDay(query.to, 'to') : new Date();
    const from = query.from?.trim()
      ? this.parseDay(query.from, 'from')
      : new Date(to.getTime() - defaultDays * DAY_MS);
    if (from.getTime() >= to.getTime()) {
      throw new BadRequestException('La date de début doit précéder la date de fin.');
    }
    return { from, to };
  }

  private parseDay(value: string, fieldName: string): Date {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException(`${fieldName} est invalide`);
    }
    return parsed;
  }
}
