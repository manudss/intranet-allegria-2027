import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { FamilyRegistrationService } from './family-registration.service';

export interface AuditEntry {
  id: number;
  action: string;
  actor: string;
  at: string;
  fromState: string | null;
  toState: string | null;
  detail: string;
}

/**
 * Traitement staff des inscriptions : journal, notes, assignation, présence, liste paginée.
 * Rien ici ne lit ni n'écrit de donnée de santé : seuls les noms d'actions du journal existant
 * (par exemple « lecture du dossier sanitaire par X ») apparaissent dans l'historique.
 */
@Injectable()
export class RegistrationStaffService {
  constructor(
    private readonly db: DataSource,
    private readonly family: FamilyRegistrationService,
  ) {}

  /** Historique complet d'un dossier, du plus récent au plus ancien. */
  async history(familyId: string, youthId: string, limit = 200): Promise<AuditEntry[]> {
    this.family.youth(await this.family.get(familyId), youthId);
    const rows = await this.db.query(
      `SELECT id, action, actor, "createdAt", "fromState", "toState", detail FROM registration_audit
       WHERE family_id=$1 AND "youthId"=$2 ORDER BY "createdAt" DESC, id DESC LIMIT $3`,
      [familyId, youthId, Math.min(Math.max(limit, 1), 500)],
    );
    return rows.map((r: Record<string, unknown>) => ({
      id: Number(r.id),
      action: String(r.action),
      actor: String(r.actor),
      at: new Date(r.createdAt as string).toISOString(),
      fromState: (r.fromState as string) ?? null,
      toState: (r.toState as string) ?? null,
      detail: String(r.detail ?? ''),
    }));
  }

  /** Note interne : visible dans l'historique, jamais par la famille. */
  async note(familyId: string, youthId: string, text: unknown, actor: string) {
    if (typeof text !== 'string' || !text.trim() || text.length > 500)
      throw new BadRequestException('Note de 1 à 500 caractères requise, sans information médicale.');
    this.family.youth(await this.family.get(familyId), youthId);
    await this.log(familyId, youthId, 'STAFF_NOTE', actor, { detail: text.trim() });
    return this.history(familyId, youthId);
  }

  async log(
    familyId: string,
    youthId: string,
    action: string,
    actor: string,
    info: { from?: string | null; to?: string | null; detail?: string } = {},
  ) {
    await this.db.query(
      'INSERT INTO registration_audit(family_id,"youthId",action,actor,"fromState","toState",detail) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [familyId, youthId, action, actor, info.from ?? null, info.to ?? null, (info.detail ?? '').slice(0, 500)],
    );
  }
}
