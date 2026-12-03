import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { FamilyRegistrationService, emailValue } from './family-registration.service';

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

  /** Membres du staff qui peuvent se voir assigner un dossier (comptes actifs de l'intranet). */
  async staffMembers(): Promise<string[]> {
    const rows = await this.db.query(
      'SELECT email FROM users WHERE "isActive" = true ORDER BY lower(email) LIMIT 500',
    );
    return rows.map((r: { email: string }) => r.email);
  }

  /** Assigne (ou libère avec null) un dossier. Journalisé avec l'ancien et le nouvel assigné. */
  async assign(familyId: string, youthId: string, assignee: unknown, actor: string) {
    const target = assignee === null || assignee === '' ? null : emailValue(assignee);
    this.family.youth(await this.family.get(familyId), youthId);
    if (target) {
      const ok = await this.db.query(
        'SELECT 1 FROM users WHERE lower(email)=lower($1) AND "isActive" = true',
        [target],
      );
      if (!ok.length) throw new BadRequestException('Cette personne n’a pas de compte actif.');
    }
    const [before] = await this.db.query(
      'SELECT assignee FROM registration_assignments WHERE family_id=$1 AND "youthId"=$2',
      [familyId, youthId],
    );
    const previous: string | null = before?.assignee ?? null;
    if ((previous ?? null) === (target ?? null)) return { assignee: target };
    if (target)
      await this.db.query(
        `INSERT INTO registration_assignments(family_id,"youthId",assignee,"assignedBy") VALUES($1,$2,$3,$4)
         ON CONFLICT(family_id,"youthId") DO UPDATE SET assignee=excluded.assignee,"assignedBy"=excluded."assignedBy","assignedAt"=now()`,
        [familyId, youthId, target, actor],
      );
    else
      await this.db.query('DELETE FROM registration_assignments WHERE family_id=$1 AND "youthId"=$2', [familyId, youthId]);
    await this.log(familyId, youthId, 'STAFF_ASSIGN', actor, {
      detail: `${previous ?? 'non assigné'} → ${target ?? 'non assigné'}`,
    });
    return { assignee: target };
  }

  /** Assignation groupée, une ligne de journal par dossier. */
  async assignMany(items: { family: string; youth: string }[], assignee: unknown, actor: string) {
    if (!Array.isArray(items) || !items.length || items.length > 100)
      throw new BadRequestException('Entre 1 et 100 dossiers.');
    for (const it of items) await this.assign(it.family, it.youth, assignee, actor);
    return { count: items.length };
  }

  /**
   * Indicateur informatif « X ouvre ce dossier » : n'empêche rien. L'ouverture est aussi
   * journalisée, au plus une fois par personne et par dossier toutes les 30 minutes.
   */
  async touch(familyId: string, youthId: string, actor: string) {
    this.family.youth(await this.family.get(familyId), youthId);
    await this.db.query(
      `INSERT INTO registration_presence(family_id,"youthId",actor,"seenAt") VALUES($1,$2,$3,now())
       ON CONFLICT(family_id,"youthId",actor) DO UPDATE SET "seenAt"=now()`,
      [familyId, youthId, actor],
    );
    const recent = await this.db.query(
      `SELECT 1 FROM registration_audit WHERE family_id=$1 AND "youthId"=$2 AND actor=$3 AND action='STAFF_OPEN'
       AND "createdAt" > now() - interval '30 minutes' LIMIT 1`,
      [familyId, youthId, actor],
    );
    if (!recent.length) await this.log(familyId, youthId, 'STAFF_OPEN', actor);
    return { ok: true };
  }

  /** Personnes ayant ouvert le dossier dans les 2 dernières minutes, par dossier (clé famille/jeune). */
  async openedBy(me: string): Promise<Map<string, string>> {
    const rows = await this.db.query(
      `SELECT family_id, "youthId", actor FROM registration_presence
       WHERE "seenAt" > now() - interval '2 minutes' AND lower(actor) <> lower($1) ORDER BY "seenAt" DESC`,
      [me],
    );
    const out = new Map<string, string>();
    for (const r of rows as { family_id: string; youthId: string; actor: string }[]) {
      const k = r.family_id + '/' + r.youthId;
      if (!out.has(k)) out.set(k, r.actor);
    }
    return out;
  }

  async assignments(): Promise<Map<string, string>> {
    const rows = await this.db.query('SELECT family_id, "youthId", assignee FROM registration_assignments');
    return new Map(rows.map((r: { family_id: string; youthId: string; assignee: string }) => [r.family_id + '/' + r.youthId, r.assignee]));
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
