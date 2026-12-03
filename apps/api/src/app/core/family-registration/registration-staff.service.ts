import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { FamilyRegistrationService, emailValue } from './family-registration.service';
import { DIOCESES } from '@mej-allegria/shared';
import type { FamilySpace, YouthDossier } from '@mej-allegria/shared';

export interface StaffRow {
  familyId: string;
  youthId: string;
  /** Révision du foyer, nécessaire pour décider. */
  revision: number;
  firstName: string;
  lastName: string;
  email: string;
  contactName: string;
  state: string;
  dioceseId: string;
  dioceseLabel: string;
  mejAgeGroup: string;
  city: string;
  submittedAt: string | null;
  updatedAt: string;
  signed: number;
  required: number;
  simulation: string;
  correction: string;
  participantId: number | null;
  assignee: string | null;
  openedBy: string | null;
}
export interface StaffQuery {
  q?: string;
  state?: string;
  assignee?: string;
  diocese?: string;
  branch?: string;
  incomplete?: string;
  /** Numéro de participant, pour le lien depuis la fiche Participant. */
  participant?: string;
  sort?: string;
  page?: number;
  pageSize?: number;
}
export type StaffFamily = Pick<FamilySpace, 'id' | 'email' | 'contact' | 'youths' | 'revision'> & { updatedAt?: string };
const STATES = ['DRAFT', 'SUBMITTED', 'CORRECTION', 'VALIDATED', 'CONFIRMED', 'REFUSED', 'CANCELLED'];
const PRIORITY: Record<string, number> = { SUBMITTED: 0, CORRECTION: 1, VALIDATED: 2, DRAFT: 3, CONFIRMED: 4, REFUSED: 5, CANCELLED: 5 };
const fold = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const dioceseLabel = (id: string, other: string) =>
  id === 'UNKNOWN' ? 'Je ne sais pas encore' : id === 'OTHER' ? 'Autre' + (other ? ' : ' + other : '') : (DIOCESES.find((d) => d.id === id)?.name ?? id);
/** Écarte les éléments mal formés et les doublons d'une liste de dossiers reçue du client. */
export function cleanItems(items: unknown): { family: string; youth: string }[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const out: { family: string; youth: string }[] = [];
  for (const it of items as { family?: unknown; youth?: unknown }[]) {
    if (typeof it?.family !== 'string' || typeof it?.youth !== 'string') throw new BadRequestException('Liste de dossiers invalide.');
    const k = it.family + '/' + it.youth;
    if (!seen.has(k)) {
      seen.add(k);
      out.push({ family: it.family, youth: it.youth });
    }
  }
  return out;
}
const csvCell = (v: unknown) => {
  let t = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;
  return '"' + t.replace(/"/g, '""') + '"';
};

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
  async history(familyId: string, youthId: string, limit = 200, seeHealthAccess = false): Promise<AuditEntry[]> {
    this.family.youth(await this.family.get(familyId), youthId);
    const rows = await this.db.query(
      `SELECT id, action, actor, "createdAt", "fromState", "toState", detail FROM registration_audit
       WHERE family_id=$1 AND "youthId"=$2 AND ($4::boolean OR action NOT LIKE 'HEALTH\\_%') ORDER BY "createdAt" DESC, id DESC LIMIT $3`,
      [familyId, youthId, Math.min(Math.max(limit, 1), 500), seeHealthAccess],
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

  /**
   * Les lignes « santé » du journal (qui a lu ou signé le dossier sanitaire) ne sont montrées
   * qu'aux personnes qui ont accès à tous les groupes. Les autres voient le reste du journal.
   */
  /** Note interne : visible dans l'historique, jamais par la famille. */
  async note(familyId: string, youthId: string, text: unknown, actor: string, seeHealthAccess = false) {
    if (typeof text !== 'string' || !text.trim() || text.length > 500)
      throw new BadRequestException('Note de 1 à 500 caractères requise, sans information médicale.');
    this.family.youth(await this.family.get(familyId), youthId);
    await this.log(familyId, youthId, 'STAFF_NOTE', actor, { detail: text.trim() });
    return this.history(familyId, youthId, 200, seeHealthAccess);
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
    items = cleanItems(items);
    if (!items.length || items.length > 100) throw new BadRequestException('Entre 1 et 100 dossiers.');
    for (const it of items) await this.assign(it.family, it.youth, assignee, actor);
    return { count: items.length };
  }

  /**
   * Indicateur informatif « X ouvre ce dossier » : n'empêche rien. L'ouverture est aussi
   * journalisée, au plus une fois par personne et par dossier toutes les 30 minutes.
   */
  async touch(familyId: string, youthId: string, actor: string) {
    this.family.youth(await this.family.get(familyId), youthId);
    await this.db.query(`DELETE FROM registration_presence WHERE "seenAt" < now() - interval '1 day'`);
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

  /** Aplatit les foyers en lignes « un jeune = une ligne », sans aucune donnée de santé. */
  async rows(families: StaffFamily[], me: string): Promise<StaffRow[]> {
    const [assigned, opened, rules] = await Promise.all([this.assignments(), this.openedBy(me), this.family.rules()]);
    const required = rules.templates.filter((t) => t.enabled && t.required).length;
    return families.flatMap((f) =>
      f.youths.map((y: YouthDossier) => ({
        familyId: f.id,
        youthId: y.id,
        revision: f.revision,
        firstName: y.identity.firstName,
        lastName: y.identity.lastName,
        email: f.email,
        contactName: (y.contactAtSubmission || f.contact).name,
        state: y.state,
        dioceseId: y.identity.dioceseId,
        dioceseLabel: dioceseLabel(y.identity.dioceseId, y.identity.otherDiocese),
        mejAgeGroup: y.identity.mejAgeGroup,
        city: y.identity.city,
        submittedAt: y.submittedAt,
        updatedAt: f.updatedAt ?? '',
        signed: y.signatures.filter((a) => !a.withdrawnAt).length,
        required,
        simulation: y.simulation,
        correction: y.correction,
        participantId: y.participantId,
        assignee: assigned.get(f.id + '/' + y.id) ?? null,
        openedBy: opened.get(f.id + '/' + y.id) ?? null,
      })),
    );
  }

  private apply(all: StaffRow[], query: StaffQuery, me: string) {
    const q = fold(String(query.q ?? '').trim());
    const wanted = String(query.state ?? '').split(',').filter((v) => STATES.includes(v));
    const byOthers = all.filter((r) => {
      if (q && !fold([r.firstName, r.lastName, r.email, r.contactName, r.city, r.dioceseLabel].join(' ')).includes(q)) return false;
      if (query.assignee === 'me' && r.assignee?.toLowerCase() !== me.toLowerCase()) return false;
      if (query.assignee === 'none' && r.assignee) return false;
      if (query.assignee && !['me', 'none', 'any'].includes(query.assignee) && r.assignee?.toLowerCase() !== query.assignee.toLowerCase()) return false;
      if (query.diocese && r.dioceseId !== query.diocese) return false;
      if (query.branch && r.mejAgeGroup !== query.branch) return false;
      if (query.incomplete === '1' && r.signed >= r.required) return false;
      if (query.participant && String(r.participantId) !== String(query.participant)) return false;
      return true;
    });
    return { byOthers, filtered: wanted.length ? byOthers.filter((r) => wanted.includes(r.state)) : byOthers };
  }

  /** Liste filtrée, triée et paginée côté serveur, avec les compteurs de statut. */
  async page(families: StaffFamily[], query: StaffQuery, me: string) {
    const { byOthers, filtered } = this.apply(await this.rows(families, me), query, me);
    const counts: Record<string, number> = { ALL: byOthers.length };
    for (const r of byOthers) counts[r.state] = (counts[r.state] ?? 0) + 1;
    const sort = query.sort ?? 'priority';
    const byDate = (a: StaffRow, b: StaffRow) => String(a.submittedAt ?? a.updatedAt).localeCompare(String(b.submittedAt ?? b.updatedAt));
    filtered.sort(
      sort === 'name'
        ? (a, b) => a.lastName.localeCompare(b.lastName, 'fr') || a.firstName.localeCompare(b.firstName, 'fr')
        : sort === 'recent'
          ? (a, b) => -byDate(a, b)
          : (a, b) => (PRIORITY[a.state] ?? 9) - (PRIORITY[b.state] ?? 9) || byDate(a, b),
    );
    const pageSize = Math.min(Math.max(Math.trunc(Number(query.pageSize) || 25), 5), 100);
    const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
    const page = Math.min(Math.max(Math.trunc(Number(query.page) || 1), 1), pages);
    return {
      rows: filtered.slice((page - 1) * pageSize, page * pageSize),
      total: filtered.length,
      page,
      pageSize,
      pages,
      counts,
      mine: byOthers.filter((r) => r.assignee?.toLowerCase() === me.toLowerCase()).length,
      unassigned: byOthers.filter((r) => !r.assignee).length,
    };
  }

  /** Décision groupée : chaque dossier est traité et journalisé séparément, les échecs sont listés. */
  async bulkReview(items: { family: string; youth: string }[], state: unknown, reason: unknown, actor: string) {
    items = cleanItems(items);
    if (!items.length || items.length > 100) throw new BadRequestException('Entre 1 et 100 dossiers.');
    if (!['VALIDATED', 'CONFIRMED', 'CORRECTION', 'REFUSED'].includes(String(state))) throw new BadRequestException('Décision invalide.');
    const failed: { family: string; youth: string; message: string }[] = [];
    let done = 0;
    for (const it of items) {
      try {
        const current = await this.family.get(it.family);
        await this.family.review(it.family, it.youth, current.revision, state, reason, actor);
        done++;
      } catch (e) {
        failed.push({ family: it.family, youth: it.youth, message: e instanceof Error ? e.message : 'Échec' });
      }
    }
    return { done, failed };
  }

  /** Export CSV des dossiers filtrés (sans donnée de santé), une ligne de journal par dossier exporté. */
  async exportCsv(families: StaffFamily[], query: StaffQuery, actor: string) {
    const wanted = this.apply(await this.rows(families, actor), query, actor).filtered;
    wanted.sort((x, y) => x.lastName.localeCompare(y.lastName, 'fr') || x.firstName.localeCompare(y.firstName, 'fr'));
    if (wanted.length > 5000) throw new BadRequestException('Export limité à 5000 dossiers : affinez les filtres.');
    const head = ['Prénom', 'Nom', 'Statut', 'Diocèse', 'Branche', 'Ville', 'Contact famille', 'E-mail', 'Assigné à', 'Attestations', 'Envoyé le'];
    const lines = [head.map(csvCell).join(',')];
    for (const r of wanted) {
      lines.push([r.firstName, r.lastName, r.state, r.dioceseLabel, r.mejAgeGroup, r.city, r.contactName, r.email, r.assignee ?? '', `${r.signed}/${r.required}`, r.submittedAt ?? ''].map(csvCell).join(','));
      await this.log(r.familyId, r.youthId, 'STAFF_EXPORT', actor);
    }
    return '\ufeff' + lines.join('\r\n') + '\r\n';
  }

  /** Dossier d'un jeune pour la fiche : foyer (contact, e-mail, révision) et dossier administratif. */
  async detail(familyId: string, youthId: string) {
    const f = await this.family.get(familyId);
    return { id: f.id, email: f.email, contact: f.contact, revision: f.revision, youth: this.family.youth(f, youthId) };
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
