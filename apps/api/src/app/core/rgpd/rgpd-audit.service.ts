import { BadRequestException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, SelectQueryBuilder } from 'typeorm';
import {
  RGPD_SENSITIVE_CATEGORIES,
  RgpdAuditAction,
  RgpdAuditEvent,
  RgpdDataCategory,
} from '../entities';
import { SearchRgpdEventsQueryDto } from './rgpd.types';

export type RgpdEventPayload = {
  userId: number | null;
  action: RgpdAuditAction;
  category: RgpdDataCategory;
  entityType: string;
  entityId: number | null;
  detail: string | null;
};

/** Durée par défaut : 6 mois, borne basse de la recommandation CNIL sur la journalisation (6 mois à 1 an). */
export const RGPD_DEFAULT_RETENTION_DAYS = 183;

const MAX_DETAIL_LENGTH = 300;

@Injectable()
export class RgpdAuditService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RgpdAuditService.name);
  private purgeTimer: NodeJS.Timeout | null = null;

  constructor(
    @InjectRepository(RgpdAuditEvent)
    private readonly eventsRepository: Repository<RgpdAuditEvent>,
    private readonly configService: ConfigService,
  ) {}

  onModuleInit(): void {
    void this.purgeExpiredEvents();
    this.purgeTimer = setInterval(() => void this.purgeExpiredEvents(), 24 * 60 * 60 * 1000);
    this.purgeTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.purgeTimer) clearInterval(this.purgeTimer);
  }

  get retentionDays(): number {
    const fromEnv = Number(this.configService.get<string>('RGPD_AUDIT_RETENTION_DAYS'));
    return Number.isFinite(fromEnv) && fromEnv > 0 ? Math.floor(fromEnv) : RGPD_DEFAULT_RETENTION_DAYS;
  }

  /** Purge automatique du journal au-delà de la durée de conservation configurée. */
  async purgeExpiredEvents(): Promise<number> {
    const cutoff = new Date(Date.now() - this.retentionDays * 24 * 60 * 60 * 1000);
    const result = await this.eventsRepository
      .createQueryBuilder()
      .delete()
      .where('"createdAt" < :cutoff', { cutoff })
      .execute();
    const deleted = result.affected ?? 0;
    if (deleted > 0) {
      this.logger.log(`Purge RGPD : ${deleted} événement(s) de plus de ${this.retentionDays} jours supprimés.`);
    }
    return deleted;
  }

  async recordEvent(payload: RgpdEventPayload): Promise<RgpdAuditEvent> {
    const event = this.eventsRepository.create({
      userId: payload.userId,
      action: payload.action,
      category: payload.category,
      entityType: payload.entityType.slice(0, 100),
      entityId: payload.entityId,
      detail: payload.detail ? payload.detail.slice(0, MAX_DETAIL_LENGTH) : null,
    });
    return this.eventsRepository.save(event);
  }

  async search(query: SearchRgpdEventsQueryDto) {
    const limit = Math.min(Math.max(Number(query.limit) || 20, 1), 100);
    const offset = Math.max(Number(query.offset) || 0, 0);

    const qb = this.eventsRepository
      .createQueryBuilder('event')
      .leftJoinAndSelect('event.user', 'user')
      .orderBy('event.createdAt', 'DESC')
      .addOrderBy('event.id', 'DESC');

    this.applyFilters(qb, query);

    const [items, total] = await qb.skip(offset).take(limit).getManyAndCount();
    return { items, total, limit, offset, retentionDays: this.retentionDays };
  }

  /** Export CSV du journal filtré (droit d'accès : filtrer par entityType + entityId de la personne). */
  async exportCsv(query: SearchRgpdEventsQueryDto): Promise<string> {
    const qb = this.eventsRepository
      .createQueryBuilder('event')
      .leftJoinAndSelect('event.user', 'user')
      .orderBy('event.createdAt', 'DESC')
      .addOrderBy('event.id', 'DESC');
    this.applyFilters(qb, query);
    const items = await qb.take(5000).getMany();

    const header = 'horodatage;utilisateur;action;categorie;element;detail';
    const rows = items.map((event) =>
      [
        event.createdAt.toISOString(),
        event.user?.email ?? 'compte supprimé',
        event.action,
        event.category,
        event.entityId !== null ? `${event.entityType}#${event.entityId}` : event.entityType,
        event.detail ?? '',
      ]
        .map((cell) => `"${String(cell).replace(/"/g, '""')}"`)
        .join(';'),
    );
    return [header, ...rows].join('\n');
  }

  private applyFilters(
    qb: SelectQueryBuilder<RgpdAuditEvent>,
    query: SearchRgpdEventsQueryDto,
  ): void {
    if (query.userId !== undefined && query.userId !== null && query.userId !== '') {
      qb.andWhere('event.user_id = :userId', { userId: Number(query.userId) });
    }
    if (query.action) {
      qb.andWhere('event.action = :action', { action: query.action });
    }
    if (query.category) {
      qb.andWhere('event.category = :category', { category: query.category });
    }
    if (query.entityType?.trim()) {
      qb.andWhere('event.entityType = :entityType', { entityType: query.entityType.trim() });
    }
    if (query.entityId !== undefined && query.entityId !== null && query.entityId !== '') {
      qb.andWhere('event.entityId = :entityId', { entityId: Number(query.entityId) });
    }
    if (query.q?.trim()) {
      const search = `%${query.q.trim()}%`;
      qb.andWhere('(event.detail ILIKE :search OR event.entityType ILIKE :search)', { search });
    }
    if (query.from?.trim()) {
      qb.andWhere('event.createdAt >= :from', { from: this.parseDate(query.from, 'from') });
    }
    if (query.to?.trim()) {
      qb.andWhere('event.createdAt <= :to', { to: this.parseDate(query.to, 'to') });
    }
  }

  private parseDate(value: string, fieldName: string): string {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException(`${fieldName} est invalide`);
    }
    return parsed.toISOString();
  }

  get sensitiveCategories(): readonly RgpdDataCategory[] {
    return RGPD_SENSITIVE_CATEGORIES;
  }
}
