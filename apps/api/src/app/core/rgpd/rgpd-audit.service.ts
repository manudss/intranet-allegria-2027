import { BadRequestException, Injectable } from '@nestjs/common';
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

/**
 * Pas de purge automatique : tout est conservé pendant l'événement. La conservation de 6 mois
 * (borne basse de la recommandation CNIL) court après l'événement, puis le serveur est décommissionné.
 */
export const RGPD_RETENTION_NOTE =
  "Journaux conservés jusqu'à 6 mois après l'événement, puis serveur décommissionné";

const MAX_DETAIL_LENGTH = 300;

@Injectable()
export class RgpdAuditService {
  constructor(
    @InjectRepository(RgpdAuditEvent)
    private readonly eventsRepository: Repository<RgpdAuditEvent>,
  ) {}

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
      .leftJoin('event.user', 'user')
      .addSelect(['user.id', 'user.email'])
      .orderBy('event.createdAt', 'DESC')
      .addOrderBy('event.id', 'DESC');

    this.applyFilters(qb, query);

    const [items, total] = await qb.skip(offset).take(limit).getManyAndCount();
    return { items, total, limit, offset, retentionNote: RGPD_RETENTION_NOTE };
  }

  /** Export CSV du journal filtré (droit d'accès : filtrer par entityType + entityId de la personne). */
  async exportCsv(query: SearchRgpdEventsQueryDto): Promise<string> {
    const qb = this.eventsRepository
      .createQueryBuilder('event')
      .leftJoin('event.user', 'user')
      .addSelect(['user.id', 'user.email'])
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
        .map((cell) => `"${this.neutralizeFormula(String(cell)).replace(/"/g, '""')}"`)
        .join(';'),
    );
    return [header, ...rows].join('\n');
  }

  /** Évite qu'un tableur interprète une cellule comme une formule (=, +, -, @). */
  private neutralizeFormula(cell: string): string {
    return /^[=+\-@\t\r]/.test(cell) ? `'${cell}` : cell;
  }

  private applyFilters(
    qb: SelectQueryBuilder<RgpdAuditEvent>,
    query: SearchRgpdEventsQueryDto,
  ): void {
    const userId = this.parseOptionalInteger(query.userId, 'userId');
    if (userId !== null) {
      qb.andWhere('event.user_id = :userId', { userId });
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
    const entityId = this.parseOptionalInteger(query.entityId, 'entityId');
    if (entityId !== null) {
      qb.andWhere('event.entityId = :entityId', { entityId });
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

  /** Valeur absente = pas de filtre ; valeur non numérique = 400 (et non une erreur SQL 500). */
  private parseOptionalInteger(value: number | string | undefined | null, fieldName: string): number | null {
    if (value === undefined || value === null || value === '') return null;
    const parsed = Number(value);
    if (!Number.isInteger(parsed)) {
      throw new BadRequestException(`${fieldName} doit être un nombre entier`);
    }
    return parsed;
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
