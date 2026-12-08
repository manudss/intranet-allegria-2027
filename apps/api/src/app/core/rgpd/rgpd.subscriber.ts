import { Injectable, Logger } from '@nestjs/common';
import {
  DataSource,
  EntitySubscriberInterface,
  EventSubscriber,
  InsertEvent,
  ObjectLiteral,
  RemoveEvent,
  UpdateEvent,
} from 'typeorm';
import { RgpdAuditAction, RgpdDataCategory } from '../entities';
import { AuditContextService } from '../volunteer-audit-logs/audit-context.service';
import { RgpdAlertsService } from './rgpd-alerts.service';
import { RgpdAuditService } from './rgpd-audit.service';

/** Tables de journaux : ne jamais journaliser la journalisation elle-même. */
const EXCLUDED_TABLES = new Set([
  'rgpd_audit_events',
  'rgpd_alerts',
  'volunteer_audit_logs',
  'access_audit_logs',
  'access_scan_events',
  'access_scan_sessions',
  'shift_status_logs',
  'mission_status_logs',
  'program_change_logs',
  'person_notes_split_log',
  'access_rule_logs',
  'places_access_log',
  'program_public_exports',
  'migrations',
]);

const CATEGORY_BY_TABLE: Record<string, RgpdDataCategory> = {
  participant_health: RgpdDataCategory.SANTE,
  host_families: RgpdDataCategory.FAMILLES_ACCUEIL,
  participant_host_family_assignments: RgpdDataCategory.FAMILLES_ACCUEIL,
  hosting_groups: RgpdDataCategory.FAMILLES_ACCUEIL,
  participants: RgpdDataCategory.PARTICIPANTS,
  team_participants: RgpdDataCategory.PARTICIPANTS,
  teams: RgpdDataCategory.PARTICIPANTS,
  registration_families: RgpdDataCategory.PARTICIPANTS,
};

/** Valeurs jamais citées dans le journal (le nom du champ lui-même peut rester implicite). */
const HIDDEN_FIELD_NAMES = new Set(['passwordhash', 'password', 'token', 'accesstoken', 'refreshtoken']);

/**
 * Journalise toutes les modifications de la plateforme (création, mise à jour, suppression)
 * avec l'utilisateur à l'origine de la requête. Par minimisation, on n'écrit que des
 * métadonnées : catégorie de données, type et identifiant de l'élément, noms des champs
 * modifiés. Jamais les valeurs.
 */
@Injectable()
@EventSubscriber()
export class RgpdSubscriber implements EntitySubscriberInterface<ObjectLiteral> {
  private readonly logger = new Logger(RgpdSubscriber.name);

  constructor(
    dataSource: DataSource,
    private readonly rgpdAuditService: RgpdAuditService,
    private readonly rgpdAlertsService: RgpdAlertsService,
    private readonly auditContextService: AuditContextService,
  ) {
    dataSource.subscribers.push(this);
  }

  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  listenTo(): Function {
    return Object;
  }

  async afterInsert(event: InsertEvent<ObjectLiteral>): Promise<void> {
    await this.writeLog(event.metadata.tableName, this.resolveEntityId(event), RgpdAuditAction.CREATE, 'Création');
  }

  async afterUpdate(event: UpdateEvent<ObjectLiteral>): Promise<void> {
    // Modification par requête directe (repository.update) : TypeORM ne donne ni colonnes modifiées
    // ni identifiant, seulement les valeurs posées. On journalise alors les noms des champs.
    const columnNames = (event.updatedColumns ?? []).map((column) => column.propertyName);
    const directValues = event.entity ? Object.keys(event.entity as object) : [];
    const fields = (columnNames.length > 0 ? columnNames : directValues)
      .filter((name) => !HIDDEN_FIELD_NAMES.has(name.toLowerCase()))
      .slice(0, 8);
    const entityId = this.resolveEntityId(event);
    const base = fields.length > 0 ? `Champs modifiés : ${fields.join(', ')}` : 'Mise à jour';
    const detail = entityId === null ? `${base} (modification directe, élément non identifié)` : base;
    await this.writeLog(event.metadata.tableName, entityId, RgpdAuditAction.UPDATE, detail);
  }

  async afterRemove(event: RemoveEvent<ObjectLiteral>): Promise<void> {
    const entityId = this.resolveEntityId(event);
    await this.writeLog(
      event.metadata.tableName,
      entityId,
      RgpdAuditAction.DELETE,
      entityId === null ? 'Suppression directe (élément non identifié)' : 'Suppression',
    );
  }

  resolveEntityId(
    event: InsertEvent<ObjectLiteral> | UpdateEvent<ObjectLiteral> | RemoveEvent<ObjectLiteral>,
  ): number | null {
    const carrier = event as { entity?: { id?: unknown }; databaseEntity?: { id?: unknown } };
    const entity = carrier.entity ?? carrier.databaseEntity;
    return typeof entity?.id === 'number' ? entity.id : null;
  }

  private categoryOf(tableName: string): RgpdDataCategory {
    if (CATEGORY_BY_TABLE[tableName]) return CATEGORY_BY_TABLE[tableName];
    if (tableName.startsWith('volunteer')) return RgpdDataCategory.BENEVOLES;
    return RgpdDataCategory.AUTRE;
  }

  private async writeLog(
    tableName: string,
    entityId: number | null,
    action: RgpdAuditAction,
    detail: string,
  ): Promise<void> {
    if (EXCLUDED_TABLES.has(tableName)) return;
    const userId = this.auditContextService.getUserId();
    // Hors contexte d'une requête (seed, tâches système), rien n'est journalisé :
    // la traçabilité ne suit que les actions des utilisateurs.
    if (userId === null) return;
    try {
      const event = await this.rgpdAuditService.recordEvent({
        userId,
        action,
        category: this.categoryOf(tableName),
        entityType: tableName,
        entityId,
        detail,
      });
      void this.rgpdAlertsService.evaluateEvent(event);
    } catch (error) {
      // La traçabilité ne doit jamais faire échouer l'écriture métier d'origine, mais l'échec se voit dans les logs.
      this.logger.error(`Journal RGPD : écriture impossible (${tableName}) : ${(error as Error).message}`);
    }
  }
}
