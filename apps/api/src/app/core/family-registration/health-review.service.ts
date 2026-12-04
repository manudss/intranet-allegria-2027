import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  HEALTH_PRESET_GROUPS,
  HEALTH_STATUSES,
  canBulkValidate,
  healthSignals,
  transitionError,
} from '@mej-allegria/shared';
import type { HealthSignal, HealthStatus } from '@mej-allegria/shared';
import { FamilyRegistrationService, emailValue } from './family-registration.service';
import { RegistrationHealthService } from './registration-health.service';

export interface HealthRowIn {
  familyId: string;
  youthId: string;
  attested: boolean;
  [key: string]: unknown;
}
interface ReviewRow {
  family_id: string;
  youthId: string;
  status: HealthStatus;
  statusBy: string | null;
  statusAt: string;
  followUpBy: string | null;
  assignee: string | null;
}
const key = (f: string, y: string) => f + '/' + y;
const isStatus = (v: unknown): v is HealthStatus => HEALTH_STATUSES.includes(v as HealthStatus);
const items = (raw: unknown) => {
  if (!Array.isArray(raw) || !raw.length || raw.length > 200) throw new BadRequestException('Entre 1 et 200 dossiers.');
  return raw.map((r) => {
    const o = (r ?? {}) as { family?: unknown; youth?: unknown };
    if (typeof o.family !== 'string' || typeof o.youth !== 'string') throw new BadRequestException('Dossier invalide.');
    return { family: o.family, youth: o.youth };
  });
};

/**
 * Validation santé : statut propre à la santé, signaux calculés côté serveur (jamais le détail
 * médical dans la liste), groupes de suivi, notes de l'équipe santé et demandes d'informations.
 * Chaque changement écrit une ligne dans le journal (registration_audit, en ajout seul).
 */
@Injectable()
export class HealthReviewService {
  constructor(
    private readonly db: DataSource,
    private readonly health: RegistrationHealthService,
    private readonly families: FamilyRegistrationService,
  ) {}

  private async log(family: string, youth: string, action: string, actor: string, info: { from?: string; to?: string; detail?: string } = {}) {
    await this.db.query(
      'INSERT INTO registration_audit(family_id,"youthId",action,actor,"fromState","toState",detail) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [family, youth, action, actor, info.from ?? null, info.to ?? null, (info.detail ?? '').slice(0, 500)],
    );
  }

  /** Une fiche doit être transmise (jamais un brouillon) pour recevoir une décision. */
  private async ensure(family: string, youth: string) {
    const f = await this.families.get(family);
    const y = this.families.youth(f, youth);
    if (y.state === 'DRAFT') throw new NotFoundException('Dossier non envoyé');
    return y;
  }

  async groups() {
    const rows: { id: number; presetKey: string | null; name: string }[] = await this.db.query(
      'SELECT id,"presetKey",name FROM health_follow_groups ORDER BY ("presetKey" IS NULL), id',
    );
    return rows.map((g) => ({
      id: g.id,
      name: g.name,
      preset: !!g.presetKey,
      signal: HEALTH_PRESET_GROUPS.find((p) => p.key === g.presetKey)?.signal ?? null,
    }));
  }

  /** Liste enrichie : statut santé, signaux, groupes, assignation, notes. Aucune donnée médicale détaillée. */
  async enrich(rows: HealthRowIn[], me: string) {
    const [reviews, members, notes, open, groups, staff] = await Promise.all([
      this.db.query('SELECT * FROM health_reviews') as Promise<ReviewRow[]>,
      this.db.query('SELECT family_id,"youthId",group_id FROM health_follow_members') as Promise<{ family_id: string; youthId: string; group_id: number }[]>,
      this.db.query('SELECT family_id,"youthId",count(*)::int AS n FROM health_notes GROUP BY 1,2') as Promise<{ family_id: string; youthId: string; n: number }[]>,
      this.db.query('SELECT family_id,"youthId",count(*)::int AS n FROM health_info_requests WHERE "answeredAt" IS NULL GROUP BY 1,2') as Promise<{ family_id: string; youthId: string; n: number }[]>,
      this.groups(),
      this.db.query(`SELECT lower(email) AS email FROM users WHERE "isActive" = true ORDER BY email`) as Promise<{ email: string }[]>,
    ]);
    const review = new Map(reviews.map((r) => [key(r.family_id, r.youthId), r]));
    const groupIds = new Map<string, number[]>();
    for (const m of members) groupIds.set(key(m.family_id, m.youthId), [...(groupIds.get(key(m.family_id, m.youthId)) ?? []), m.group_id]);
    const noteCount = new Map(notes.map((n) => [key(n.family_id, n.youthId), n.n]));
    const openCount = new Map(open.map((n) => [key(n.family_id, n.youthId), n.n]));
    const out = [];
    for (const r of rows) {
      let signals: HealthSignal[] = [];
      try {
        const h = await this.health.staffHealth(r.familyId, r.youthId);
        if (h) signals = healthSignals(h);
      } catch {
        signals = [];
      }
      const rv = review.get(key(r.familyId, r.youthId));
      out.push({
        ...r,
        status: (rv?.status ?? 'TO_REVIEW') as HealthStatus,
        statusAt: rv?.statusAt ?? null,
        statusBy: rv?.statusBy ?? null,
        followUpBy: rv?.followUpBy ?? null,
        assignee: rv?.assignee ?? null,
        signals,
        groupIds: groupIds.get(key(r.familyId, r.youthId)) ?? [],
        notes: noteCount.get(key(r.familyId, r.youthId)) ?? 0,
        openRequests: openCount.get(key(r.familyId, r.youthId)) ?? 0,
        bulkOk: false as boolean,
      });
    }
    for (const r of out) r.bulkOk = canBulkValidate({ status: r.status, attested: r.attested, signals: r.signals });
    return { rows: out, groups, staff: staff.map((s) => s.email), me: me.toLowerCase() };
  }

  private async current(family: string, youth: string) {
    const [r]: ReviewRow[] = await this.db.query('SELECT * FROM health_reviews WHERE family_id=$1 AND "youthId"=$2', [family, youth]);
    return r ?? null;
  }

  private async attested(family: string, youth: string) {
    const h = await this.health.staffHealth(family, youth).catch(() => null);
    return !!h?.signature;
  }

  /** Change le statut santé. Refuse sans attestation, et sans second regard pour un dossier en suivi. */
  async setStatus(family: string, youth: string, to: unknown, reason: unknown, actor: string) {
    if (!isStatus(to)) throw new BadRequestException('Statut inconnu.');
    await this.ensure(family, youth);
    const before = await this.current(family, youth);
    const from = (before?.status ?? 'TO_REVIEW') as HealthStatus;
    const text = typeof reason === 'string' ? reason.trim().slice(0, 300) : '';
    const err = transitionError(from, to, {
      attested: await this.attested(family, youth),
      signals: 0,
      followUpBy: before?.followUpBy ?? null,
      actor,
    });
    if (err) throw new ConflictException(err);
    if (from === to) return { status: to };
    await this.db.query(
      `INSERT INTO health_reviews(family_id,"youthId",status,"statusBy","statusAt","followUpBy") VALUES($1,$2,$3,$4,now(),$5)
       ON CONFLICT(family_id,"youthId") DO UPDATE SET status=excluded.status,"statusBy"=excluded."statusBy","statusAt"=now(),
       "followUpBy"=CASE WHEN excluded.status='FOLLOW_UP' THEN excluded."statusBy" WHEN excluded.status='VALIDATED' THEN NULL ELSE health_reviews."followUpBy" END`,
      [family, youth, to, actor, to === 'FOLLOW_UP' ? actor : null],
    );
    await this.log(family, youth, 'HEALTH_STATUS', actor, { from, to, detail: text });
    return { status: to };
  }

  /** Valide en lot les dossiers sans signal, attestés et à examiner. Les autres sont ignorés et comptés. */
  async bulkValidate(raw: unknown, actor: string) {
    const list = items(raw);
    let done = 0;
    let skipped = 0;
    for (const it of list) {
      const y = await this.ensure(it.family, it.youth).catch(() => null);
      const h = y ? await this.health.staffHealth(it.family, it.youth).catch(() => null) : null;
      const rv = await this.current(it.family, it.youth);
      const status = (rv?.status ?? 'TO_REVIEW') as HealthStatus;
      if (!h || !canBulkValidate({ status, attested: !!h.signature, signals: healthSignals(h) })) {
        skipped++;
        continue;
      }
      await this.setStatus(it.family, it.youth, 'VALIDATED', 'Rien à signaler (lot)', actor);
      done++;
    }
    return { validated: done, skipped };
  }

  async addNote(family: string, youth: string, body: unknown, actor: string) {
    await this.ensure(family, youth);
    const text = typeof body === 'string' ? body.trim() : '';
    if (!text || text.length > 2000) throw new BadRequestException('Note vide ou trop longue (2000 caractères).');
    const [row] = await this.db.query(
      'INSERT INTO health_notes(family_id,"youthId",author,body) VALUES($1,$2,$3,$4) RETURNING id,author,body,"createdAt"',
      [family, youth, actor, text],
    );
    await this.log(family, youth, 'HEALTH_NOTE', actor, { detail: 'Note ajoutée' });
    return row;
  }

  async notes(family: string, youth: string) {
    await this.ensure(family, youth);
    return this.db.query('SELECT id,author,body,"createdAt" FROM health_notes WHERE family_id=$1 AND "youthId"=$2 ORDER BY "createdAt" DESC', [family, youth]);
  }

  async journal(family: string, youth: string) {
    await this.ensure(family, youth);
    return this.db.query(
      `SELECT id,action,actor,"fromState","toState",detail,"createdAt" FROM registration_audit
       WHERE family_id=$1 AND "youthId"=$2 AND action LIKE 'HEALTH\\_%' ORDER BY "createdAt" DESC LIMIT 200`,
      [family, youth],
    );
  }

  async createGroup(name: unknown, actor: string) {
    const n = typeof name === 'string' ? name.trim() : '';
    if (n.length < 2 || n.length > 60) throw new BadRequestException('Nom du groupe : 2 à 60 caractères.');
    const exists = await this.db.query('SELECT 1 FROM health_follow_groups WHERE lower(name)=lower($1)', [n]);
    if (exists.length) throw new ConflictException('Ce groupe existe déjà.');
    const [g] = await this.db.query('INSERT INTO health_follow_groups(name,"createdBy") VALUES($1,$2) RETURNING id,name', [n, actor]);
    return { id: g.id, name: g.name, preset: false, signal: null };
  }

  async deleteGroup(id: number) {
    const [g] = await this.db.query('SELECT "presetKey" FROM health_follow_groups WHERE id=$1', [id]);
    if (!g) throw new NotFoundException('Groupe introuvable');
    if (g.presetKey) throw new ConflictException('Un groupe prédéfini ne peut pas être supprimé.');
    await this.db.query('DELETE FROM health_follow_groups WHERE id=$1', [id]);
    return { ok: true };
  }

  /** Remplace les groupes de suivi d'une personne ; une ligne de journal par ajout ou retrait. */
  async setGroups(family: string, youth: string, ids: unknown, actor: string) {
    await this.ensure(family, youth);
    if (!Array.isArray(ids) || ids.some((i) => !Number.isInteger(i)) || ids.length > 30) throw new BadRequestException('Groupes invalides.');
    const valid: { id: number; name: string }[] = await this.db.query('SELECT id,name FROM health_follow_groups WHERE id = ANY($1::int[])', [ids]);
    if (valid.length !== new Set(ids).size) throw new BadRequestException('Groupe inconnu.');
    const now: { group_id: number }[] = await this.db.query('SELECT group_id FROM health_follow_members WHERE family_id=$1 AND "youthId"=$2', [family, youth]);
    const before = new Set(now.map((n) => n.group_id));
    const after = new Set<number>(ids as number[]);
    const names = new Map((await this.groups()).map((g) => [g.id, g.name]));
    for (const id of after)
      if (!before.has(id)) {
        await this.db.query('INSERT INTO health_follow_members(family_id,"youthId",group_id,"addedBy") VALUES($1,$2,$3,$4)', [family, youth, id, actor]);
        await this.log(family, youth, 'HEALTH_GROUP', actor, { detail: 'Ajouté au groupe : ' + names.get(id) });
      }
    for (const id of before)
      if (!after.has(id)) {
        await this.db.query('DELETE FROM health_follow_members WHERE family_id=$1 AND "youthId"=$2 AND group_id=$3', [family, youth, id]);
        await this.log(family, youth, 'HEALTH_GROUP', actor, { detail: 'Retiré du groupe : ' + (names.get(id) ?? id) });
      }
    return { groupIds: [...after] };
  }

  async assign(family: string, youth: string, assignee: unknown, actor: string) {
    await this.ensure(family, youth);
    const target = assignee === null || assignee === '' ? null : emailValue(assignee);
    if (target) {
      const ok = await this.db.query('SELECT 1 FROM users WHERE lower(email)=lower($1) AND "isActive" = true', [target]);
      if (!ok.length) throw new BadRequestException('Cette personne n’a pas de compte actif.');
    }
    const before = await this.current(family, youth);
    await this.db.query(
      `INSERT INTO health_reviews(family_id,"youthId",assignee) VALUES($1,$2,$3)
       ON CONFLICT(family_id,"youthId") DO UPDATE SET assignee=excluded.assignee`,
      [family, youth, target],
    );
    await this.log(family, youth, 'HEALTH_ASSIGN', actor, { detail: `${before?.assignee ?? 'non assigné'} → ${target ?? 'non assigné'}` });
    return { assignee: target };
  }

  /** Question posée à la famille. Le texte n'est lu que dans l'espace famille, jamais dans un courriel. */
  async requestInfo(family: string, youth: string, question: unknown, kind: unknown, actor: string) {
    await this.ensure(family, youth);
    const q = typeof question === 'string' ? question.trim() : '';
    if (q.length < 5 || q.length > 1000) throw new BadRequestException('Question : 5 à 1000 caractères.');
    const k = ['DETAIL', 'DOCUMENT', 'VACCINE'].includes(String(kind)) ? String(kind) : 'DETAIL';
    const [row] = await this.db.query(
      'INSERT INTO health_info_requests(family_id,"youthId",question,kind,"requestedBy") VALUES($1,$2,$3,$4,$5) RETURNING id',
      [family, youth, q, k, actor],
    );
    const before = await this.current(family, youth);
    await this.db.query(
      `INSERT INTO health_reviews(family_id,"youthId",status,"statusBy","statusAt") VALUES($1,$2,'INFO_REQUESTED',$3,now())
       ON CONFLICT(family_id,"youthId") DO UPDATE SET status='INFO_REQUESTED',"statusBy"=excluded."statusBy","statusAt"=now()`,
      [family, youth, actor],
    );
    await this.log(family, youth, 'HEALTH_INFO_REQUEST', actor, { from: before?.status ?? 'TO_REVIEW', to: 'INFO_REQUESTED', detail: 'Question posée à la famille' });
    return { id: row.id };
  }

  async requests(family: string, youth: string) {
    await this.ensure(family, youth);
    return this.db.query(
      'SELECT id,question,kind,"requestedBy","requestedAt",answer,"answeredAt" FROM health_info_requests WHERE family_id=$1 AND "youthId"=$2 ORDER BY "requestedAt" DESC',
      [family, youth],
    );
  }
}
