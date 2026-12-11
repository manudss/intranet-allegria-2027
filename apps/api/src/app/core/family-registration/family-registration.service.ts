import { authorizationPdf } from './signature-pdf';
import {
  signatureAppearance,
  signatureContext,
  requestSignatureCode,
  verifySignatureCode,
} from './signature-code';
import {
  familyDemoHealthOpen,
  familyHealthKeyValid,
  familyOracleHealthEnv,
  familyPreviewEnabled,
  familyPreviewHealthEnabled,
  familyRealHealthConfigured,
  familyPreviewMailEnabled,
  familyPreviewRecipientAllowed,
  PREVIEW_FAMILY_EMAIL,
} from './family-preview';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager } from 'typeorm';
import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { familyMailSettings, sendFamilyAccessCode } from './family-mail';
import {
  DEFAULT_FAMILY_RULES,
  DIOCESES,
  ageOn,
  EMPTY_CONTACT,
  EMPTY_IDENTITY,
  EMPTY_LOGISTICS,
  missingRequirements,
  newYouth,
} from '@mej-allegria/shared';
import type { FamilyContact, FamilyRules, FamilySpace, YouthDossier } from '@mej-allegria/shared';
import {
  Participant,
  ParticipantRegistrationStatus,
  PersonSource,
  ParticipantSex,
  MejAgeGroup,
} from '../entities';
/** Complément de journal : statut avant et après, motif ou note. Jamais de donnée de santé. */
export interface AuditInfo {
  from?: string;
  to?: string;
  detail?: string;
}
export const digest = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
export function plainObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new BadRequestException('Objet attendu');
  return value as Record<string, unknown>;
}
export function strings<T extends object>(raw: unknown, model: T, max = 1000): T {
  const v = plainObject(raw),
    out = { ...model };
  for (const k of Object.keys(v)) {
    if (
      !Object.prototype.hasOwnProperty.call(model, k) ||
      typeof v[k] !== 'string' ||
      (v[k] as string).length > max
    )
      throw new BadRequestException('Champ invalide : ' + k);
    (out as Record<string, unknown>)[k] = (v[k] as string).trim();
  }
  return out;
}
export function emailValue(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length > 254 || !/^\S+@\S+\.\S+$/.test(raw))
    throw new BadRequestException('Adresse e-mail invalide');
  return raw.trim().toLowerCase();
}
@Injectable()
export class FamilyRegistrationService {
  constructor(
    private readonly db: DataSource,
    private readonly config: ConfigService,
  ) {}
  async rules(): Promise<FamilyRules> {
    const rows = await this.db.query('SELECT rules FROM registration_settings WHERE id=1');
    // Délégations proposées à l'inscription (choix obligatoire, transport géré par les délégations).
    const delegations = await this.db.query(
      'SELECT id, name, diocese FROM groups ORDER BY name',
    );
    return {
      ...DEFAULT_FAMILY_RULES,
      ...rows[0]?.rules,
      delegations,
      registrationOpen: rows[0]?.rules?.previewDemoSeed
        ? familyPreviewEnabled(this.config) && rows[0].rules.registrationOpen === true
        : rows[0]?.rules?.registrationOpen === true,
      previewDemo: familyPreviewEnabled(this.config) && rows[0]?.rules?.previewDemoSeed === true,
      previewMailEnabled: familyPreviewMailEnabled(this.config),
      previewHealthSamples:
        familyPreviewEnabled(this.config) && rows[0]?.rules?.previewDemoSeed === true
          ? rows[0].rules.previewHealthSamples
          : undefined,
      healthMode: await this.healthMode(),
    };
  }
  private async healthMode(): Promise<FamilyRules['healthMode']> {
    if (!familyHealthKeyValid(this.config)) return 'PAPER';
    if (familyPreviewEnabled(this.config)) {
      return familyPreviewHealthEnabled(this.config) ? 'DIGITAL_DEMO' : 'PAPER';
    }
    if (familyRealHealthConfigured(this.config)) return 'DIGITAL_APPROVED';
    // The Oracle stack also requires the ordinary demo-health opt-in and respects the admin switch.
    return familyOracleHealthEnv(this.config) && (await familyDemoHealthOpen(this.config, this.db))
      ? 'DIGITAL_DEMO'
      : 'PAPER';
  }
  async previewSession() {
    if (!familyPreviewEnabled(this.config))
      throw new ForbiddenException('Accès de démonstration indisponible');
    const rules = await this.rules();
    if (!rules.previewDemo) throw new ForbiddenException('Seeds de démonstration requis');
    const [family] = await this.db.query('SELECT id FROM registration_families WHERE email=$1', [
      PREVIEW_FAMILY_EMAIL,
    ]);
    if (!family) throw new ForbiddenException('Famille fictive indisponible');
    const token = randomBytes(32).toString('hex');
    await this.db.query(
      `INSERT INTO registration_sessions(digest,family_id,"expiresAt") VALUES($1,$2,now()+interval '4 hours')`,
      [digest(token), family.id],
    );
    return { token, familyId: family.id };
  }
  async challenge(raw: unknown) {
    const email = emailValue(raw);
    if (familyPreviewEnabled(this.config) && !familyPreviewRecipientAllowed(this.config, email))
      throw new ForbiddenException(
        'Preview fictive : l’accès par e-mail est réservé à l’adresse de test autorisée.',
      );
    const id = randomUUID(),
      code = String(randomInt(10000000, 100000000));
    familyMailSettings(this.config);
    const recent = await this.db.query(
      'SELECT count(*)::int AS n FROM registration_challenges WHERE email=$1 AND "createdAt">now()-interval \'10 minutes\'',
      [email],
    );
    if (recent[0].n >= 3)
      throw new BadRequestException('Patientez dix minutes avant un nouveau code.');
    await this.db.query('DELETE FROM registration_challenges WHERE "expiresAt"<now()');
    await this.db.query(
      'INSERT INTO registration_challenges(id,email,digest,"expiresAt") VALUES($1,$2,$3,now()+interval \'10 minutes\')',
      [id, email, digest(id + code)],
    );
    try {
      await sendFamilyAccessCode(this.config, email, code, id);
    } catch {
      await this.db.query('DELETE FROM registration_challenges WHERE id=$1', [id]);
      throw new ServiceUnavailableException("Le code n'a pas pu être envoyé. Réessayez plus tard.");
    }
    return { challengeId: id, message: 'Un code valable dix minutes a été envoyé.' };
  }
  async verify(id: string, code: string) {
    if (!/^[0-9a-f-]{36}$/.test(id) || !/^\d{8}$/.test(code))
      throw new UnauthorizedException('Code invalide ou expiré');
    const result = await this.db.transaction(async (m) => {
      const rows = await m.query('SELECT * FROM registration_challenges WHERE id=$1 FOR UPDATE', [
          id,
        ]),
        c = rows[0];
      if (!c || new Date(c.expiresAt) <= new Date() || c.attempts >= 5) return null;
      if (!timingSafeEqual(Buffer.from(c.digest, 'hex'), Buffer.from(digest(id + code), 'hex'))) {
        await m.query('UPDATE registration_challenges SET attempts=attempts+1 WHERE id=$1', [id]);
        return null;
      }
      await m.query('DELETE FROM registration_challenges WHERE id=$1', [id]);
      const familyId = randomUUID(),
        initial: FamilySpace = {
          id: familyId,
          email: c.email,
          contact: { ...EMPTY_CONTACT },
          youths: [],
          revision: 0,
          updatedAt: new Date().toISOString(),
        };
      await m.query(
        'INSERT INTO registration_families(id,email,dossier) VALUES($1,$2,$3) ON CONFLICT(email) DO NOTHING',
        [familyId, c.email, initial],
      );
      const [family] = await m.query('SELECT id FROM registration_families WHERE email=$1', [
        c.email,
      ]);
      const token = randomBytes(32).toString('hex');
      await m.query('DELETE FROM registration_sessions WHERE "expiresAt"<now()');
      await m.query(
        'INSERT INTO registration_sessions(digest,family_id,"expiresAt") VALUES($1,$2,now()+interval \'30 days\')',
        [digest(token), family.id],
      );
      return { token, familyId: family.id };
    });
    if (!result) throw new UnauthorizedException('Code invalide ou expiré');
    return result;
  }
  async session(token: string): Promise<string> {
    if (!/^[a-f0-9]{64}$/.test(token || ''))
      throw new UnauthorizedException('Reconnectez-vous pour retrouver vos dossiers.');
    const [s] = await this.db.query(
      'SELECT family_id FROM registration_sessions WHERE digest=$1 AND "expiresAt">now()',
      [digest(token)],
    );
    if (!s) throw new UnauthorizedException('Session expirée. Vos dossiers restent sauvegardés.');
    return s.family_id;
  }
  async logout(token: string) {
    await this.db.query('DELETE FROM registration_sessions WHERE digest=$1', [digest(token || '')]);
  }
  async get(id: string) {
    const [f] = await this.db.query('SELECT dossier FROM registration_families WHERE id=$1', [id]);
    if (!f) throw new NotFoundException();
    return f.dossier as FamilySpace;
  }
  async mutate(
    id: string,
    revision: number,
    action: string,
    work: (space: FamilySpace, m: EntityManager) => Promise<void>,
    youthId?: string,
    actor?: string,
    audit?: AuditInfo,
  ) {
    return this.db.transaction(async (m) => {
      const [row] = await m.query(
        'SELECT dossier FROM registration_families WHERE id=$1 FOR UPDATE',
        [id],
      );
      if (!row) throw new NotFoundException();
      const s = row.dossier as FamilySpace;
      if (s.revision !== revision)
        throw new ConflictException(
          "Une autre fenêtre a modifié le dossier. Rechargez avant de continuer ; votre saisie n'a pas été écrasée.",
        );
      await work(s, m);
      s.revision++;
      s.updatedAt = new Date().toISOString();
      await m.query('UPDATE registration_families SET dossier=$1,"updatedAt"=now() WHERE id=$2', [
        s,
        id,
      ]);
      if (audit)
        await m.query(
          'INSERT INTO registration_audit(family_id,"youthId",action,actor,"fromState","toState",detail) VALUES($1,$2,$3,$4,$5,$6,$7)',
          [id, youthId || null, action, actor || s.email, audit.from || null, audit.to || null, (audit.detail || '').slice(0, 500)],
        );
      else
        await m.query(
          'INSERT INTO registration_audit(family_id,"youthId",action,actor) VALUES($1,$2,$3,$4)',
          [id, youthId || null, action, actor || s.email],
        );
      return s;
    });
  }
  youth(s: FamilySpace, id: string) {
    const y = s.youths.find((y) => y.id === id);
    if (!y) throw new NotFoundException('Dossier introuvable');
    return y;
  }

  /**
   * Trajets aller/retour du jeune, visibles par la famille : statut (a placer
   * tant que la delegation n'a pas affecte de transport, puis place),
   * transport, horaires, lieu de rendez-vous, infos pratiques rédigées pour les
   * parents et contact des responsables de la délégation. Aucune donnée de santé.
   */
  async transportForYouth(id: string, youthId: string) {
    const space = await this.get(id);
    const y = this.youth(space, youthId);
    if (!y.participantId) return { participantId: null, journeys: [] };
    const rows = (await this.db.query(
      `SELECT a.direction, a.transport_id, t.name, t."transportMode" AS mode,
              t."departureDatetime", t."arrivalDatetime", t."meetingPoint", t."practicalInfo",
              g.id AS delegation_id, g.name AS delegation_name
       FROM transport_assignments a
       JOIN groups g ON g.id = a.delegation_id
       LEFT JOIN delegation_transports t ON t.id = a.transport_id
       WHERE a."personType"='PARTICIPANT' AND a."personId"=$1`,
      [y.participantId],
    )) as {
      direction: 'ALLER' | 'RETOUR';
      transport_id: number | null;
      name: string | null;
      mode: string | null;
      departureDatetime: string | null;
      arrivalDatetime: string | null;
      meetingPoint: string | null;
      practicalInfo: string | null;
      delegation_id: number;
      delegation_name: string;
    }[];
    const contacts = async (delegationId: number) =>
      (await this.db.query(
        `SELECT DISTINCT u.email, v."firstName", v."lastName"
         FROM user_group_scopes s
         JOIN users u ON u.id = s.user_id AND u."isActive" = true
         LEFT JOIN volunteers v ON v.user_id = u.id
         WHERE s.group_id=$1
         ORDER BY u.email`,
        [delegationId],
      )) as { email: string; firstName: string | null; lastName: string | null }[];
    // Un jeune fraichement envoye n'a pas encore de ligne d'affectation : sa
    // famille doit quand meme voir le statut « a placer » et les contacts de
    // SA delegation (son groupe), pour les deux sens.
    const ownDelegation = (await this.db.query(
      `SELECT g.id, g.name FROM participants p JOIN groups g ON g.id = p.group_id WHERE p.id=$1`,
      [y.participantId],
    )) as { id: number; name: string }[];
    const journeys = [];
    const byDirection = new Map(rows.map((r) => [r.direction, r]));
    for (const direction of ['ALLER', 'RETOUR'] as const) {
      const row = byDirection.get(direction);
      if (row) {
        journeys.push({
          direction: row.direction,
          status: row.transport_id ? 'PLACED' : 'TO_ASSIGN',
          delegation: { id: row.delegation_id, name: row.delegation_name },
          transport: row.transport_id
            ? {
                name: row.name,
                mode: row.mode,
                departureDatetime: row.departureDatetime,
                arrivalDatetime: row.arrivalDatetime,
                meetingPoint: row.meetingPoint,
                practicalInfo: row.practicalInfo,
              }
            : null,
          contacts: (await contacts(row.delegation_id)).map((c) => ({
            name: c.firstName ? `${c.firstName} ${c.lastName ?? ''}`.trim() : c.email,
            email: c.email,
          })),
        });
      } else if (ownDelegation.length) {
        const d = ownDelegation[0];
        journeys.push({
          direction,
          status: 'TO_ASSIGN',
          delegation: { id: d.id, name: d.name },
          transport: null,
          contacts: (await contacts(d.id)).map((c) => ({
            name: c.firstName ? `${c.firstName} ${c.lastName ?? ''}`.trim() : c.email,
            email: c.email,
          })),
        });
      }
    }
    return { participantId: y.participantId, journeys };
  }
  editable(y: YouthDossier) {
    if (!['DRAFT', 'CORRECTION'].includes(y.state))
      throw new ForbiddenException(
        'Le dossier envoyé est en lecture seule. Demandez une correction à l’organisation.',
      );
  }
  add(id: string, revision: number) {
    return this.mutate(id, revision, 'YOUTH_CREATED', async (s) => {
      if (s.youths.length >= 10)
        throw new BadRequestException('Dix jeunes maximum par espace. Contactez l’organisation.');
      s.youths.push(newYouth(randomUUID(), s.contact.city));
    });
  }
  saveContact(id: string, revision: number, raw: unknown) {
    const contact = strings(raw, EMPTY_CONTACT) as FamilyContact;
    return this.mutate(id, revision, 'CONTACT_SAVED', async (s, m) => {
      if (JSON.stringify(s.contact) === JSON.stringify(contact)) return;
      for (const y of s.youths.filter((y) => ['DRAFT', 'CORRECTION'].includes(y.state))) {
        y.signatures = y.signatures.map((a) => ({
          ...a,
          withdrawnAt: a.withdrawnAt || new Date().toISOString(),
        }));
        await m.query(
          'UPDATE registration_health SET "signatureValid"=false WHERE family_id=$1 AND "youthId"=$2',
          [id, y.id],
        );
      }
      s.contact = contact;
    });
  }
  saveYouth(id: string, youthId: string, revision: number, raw: unknown) {
    const p = plainObject(raw);
    if (
      Object.keys(p).some(
        (k) => !['identity', 'logistics', 'currentPage', 'simulation'].includes(k),
      )
    )
      throw new BadRequestException('Champ non modifiable');
    return this.mutate(
      id,
      revision,
      'DRAFT_SAVED',
      async (s, m) => {
        const y = this.youth(s, youthId);
        this.editable(y);
        const before = JSON.stringify([y.identity, y.logistics]);
        if (p.identity) y.identity = strings(p.identity, EMPTY_IDENTITY);
        if (p.logistics) y.logistics = strings(p.logistics, EMPTY_LOGISTICS);
        if (p.currentPage !== undefined) {
          if (
            !Number.isInteger(p.currentPage) ||
            Number(p.currentPage) < 0 ||
            Number(p.currentPage) > 6
          )
            throw new BadRequestException();
          y.currentPage = Number(p.currentPage);
        }
        if (p.simulation !== undefined) {
          if (!['NOT_TESTED', 'SUCCESS', 'FAILURE', 'CANCELLED'].includes(String(p.simulation)))
            throw new BadRequestException();
          y.simulation = p.simulation as YouthDossier['simulation'];
        }
        if (before !== JSON.stringify([y.identity, y.logistics])) {
          y.signatures = y.signatures.map((a) => ({
            ...a,
            withdrawnAt: a.withdrawnAt || new Date().toISOString(),
          }));
          await m.query(
            'UPDATE registration_health SET "signatureValid"=false WHERE family_id=$1 AND "youthId"=$2',
            [id, youthId],
          );
        }
        y.revision++;
      },
      youthId,
    );
  }
  async signatureAction(
    id: string,
    youthId: string,
    revision: number,
    raw: unknown,
    requestCode = false,
  ) {
    const p = plainObject(raw),
      rules = await this.rules(),
      template = rules.templates.find((t) => t.id === p.templateId && t.enabled);
    if (
      !template ||
      !template.text ||
      p.version !== template.version ||
      p.accepted !== true ||
      typeof p.signerName !== 'string' ||
      !p.signerName.trim() ||
      p.signerName.length > 180 ||
      !['LEGAL', 'SELF_ADULT'].includes(String(p.capacity))
    )
      throw new BadRequestException('Relisez le document et identifiez le signataire.');
    const family = await this.get(id),
      youth = this.youth(family, youthId),
      appearance = await signatureAppearance(p.appearance);
    this.editable(youth);
    if (family.revision !== revision)
      throw new BadRequestException('Le dossier a changé. Relisez le document.');
    if (
      p.capacity === 'SELF_ADULT' &&
      (ageOn(youth.identity.dateOfBirth, new Date().toISOString().slice(0, 10)) ?? -1) < 18
    )
      throw new BadRequestException('Un représentant légal est nécessaire pour un mineur.');
    const context = signatureContext(
      'TEMPLATE:' + template.id,
      id,
      youthId,
      revision,
      family.revision,
      { template, identity: youth.identity, logistics: youth.logistics, contact: family.contact },
      {
        signerName: String(p.signerName).trim(),
        capacity: String(p.capacity),
        appearance,
        version: p.version,
        accepted: true,
      },
    );
    if (requestCode) return requestSignatureCode(this.db, this.config, id, family.email, context);
    const verification = await verifySignatureCode(
      this.db,
      family.email,
      context,
      p.challengeId,
      p.code,
    );
    return this.mutate(
      id,
      revision,
      'DOCUMENT_ATTESTED',
      async (s) => {
        const y = this.youth(s, youthId);
        this.editable(y);
        if (
          p.capacity === 'SELF_ADULT' &&
          (ageOn(y.identity.dateOfBirth, new Date().toISOString().slice(0, 10)) ?? -1) < 18
        )
          throw new BadRequestException('Un représentant légal est nécessaire pour un mineur.');
        const content = JSON.stringify({
          template,
          identity: y.identity,
          logistics: y.logistics,
          contact: s.contact,
        });
        y.signatures = y.signatures.map((a) =>
          a.templateId === template.id
            ? { ...a, withdrawnAt: a.withdrawnAt || new Date().toISOString() }
            : a,
        );
        y.signatures.push({
          templateId: template.id,
          version: template.version,
          digest: digest(content),
          snapshot: content,
          signerName: String(p.signerName).trim(),
          capacity: String(p.capacity),
          signedAt: new Date().toISOString(),
          appearance,
          verification,
        });
        const signed = y.signatures[y.signatures.length - 1];
        const bytes = Buffer.from(await authorizationPdf(content, signed));
        signed.document = { pdfBase64: bytes.toString('base64'), digest: digest(bytes) };
      },
      youthId,
    );
  }
  async sign(id: string, youthId: string, revision: number, raw: unknown) {
    return (await this.signatureAction(id, youthId, revision, raw)) as FamilySpace;
  }
  async requestSignatureCode(id: string, youthId: string, revision: number, raw: unknown) {
    return this.signatureAction(id, youthId, revision, raw, true);
  }
  async submit(id: string, youthId: string, revision: number, accepted: unknown) {
    const rules = await this.rules();
    if (!rules.registrationOpen)
      throw new ForbiddenException(
        "L'envoi final n'est pas encore ouvert par l'organisation. Vos brouillons restent sauvegardés.",
      );
    if (accepted !== true)
      throw new BadRequestException('Veuillez relire et attester le récapitulatif.');
    return this.mutate(
      id,
      revision,
      'DOSSIER_SUBMITTED',
      async (s, m) => {
        const y = this.youth(s, youthId);
        this.editable(y);
        const missing = missingRequirements(y, s.contact, rules);
        if (missing.length)
          throw new BadRequestException({ message: 'Dossier à compléter', missing });
        if (rules.healthMode !== 'PAPER') {
          const [health] = await m.query(
            'SELECT envelope,"signatureValid" FROM registration_health WHERE family_id=$1 AND "youthId"=$2',
            [id, youthId],
          );
          if (!health?.signatureValid)
            throw new BadRequestException('Relisez et attestez la fiche sanitaire avant envoi.');
          await m.query(
            'INSERT INTO registration_health_submissions(family_id,"youthId",envelope) VALUES($1,$2,$3) ON CONFLICT(family_id,"youthId") DO UPDATE SET envelope=excluded.envelope,"submittedAt"=now()',
            [id, youthId, health.envelope],
          );
        }
        const delegationId = Number(y.identity.delegationId);
        const [delegation] = Number.isInteger(delegationId)
          ? await m.query('SELECT id FROM groups WHERE id=$1', [delegationId])
          : [];
        if (!delegation) throw new BadRequestException('Délégation de départ inconnue');
        const repo = m.getRepository(Participant);
        const participant = await repo.save(
          repo.create({
            ...(y.participantId ? { id: y.participantId } : {}),
            group: delegation,
            firstName: y.identity.firstName,
            lastName: y.identity.lastName,
            dateOfBirth: y.identity.dateOfBirth,
            sex: y.identity.sex as ParticipantSex,
            mejAgeGroup: y.identity.mejAgeGroup as MejAgeGroup,
            diocese:
              DIOCESES.find((d) => d.id === y.identity.dioceseId)?.name ||
              y.identity.otherDiocese ||
              'Non renseigné',
            city: y.identity.city || s.contact.city,
            emergencyContactName: s.contact.emergencyName,
            emergencyContactPhone: s.contact.emergencyPhone,
            status: ParticipantRegistrationStatus.PENDING,
            source: PersonSource.PUBLIC_FORM,
          }),
        );
        y.participantId = participant.id;
        y.contactAtSubmission = structuredClone(s.contact);
        y.state = 'SUBMITTED';
        y.submittedAt = new Date().toISOString();
        y.administrativeAtSubmission = structuredClone({
          identity: y.identity,
          logistics: y.logistics,
          signatures: y.signatures,
          simulation: y.simulation,
          paperHealth: y.paperHealth,
          submittedAt: y.submittedAt,
          participantId: y.participantId,
        });
      },
      youthId,
    );
  }
  async list() {
    const rows = await this.db.query(
      'SELECT id,email,dossier FROM registration_families ORDER BY "updatedAt" DESC ',
    );
    return rows.map((r: { id: string; email: string; dossier: FamilySpace }) => ({
      id: r.id,
      email: r.email,
      contact: r.dossier.contact,
      youths: r.dossier.youths,
      revision: r.dossier.revision,
    }));
  }
  async review(
    id: string,
    youthId: string,
    revision: number,
    state: unknown,
    reason: unknown,
    actor = 'staff',
  ) {
    if (!['CORRECTION', 'VALIDATED', 'CONFIRMED', 'REFUSED', 'CANCELLED'].includes(String(state)))
      throw new BadRequestException();
    if (state === 'CORRECTION' && (typeof reason !== 'string' || !reason.trim()))
      throw new BadRequestException('Motif de correction requis, sans information médicale.');
    const audit: AuditInfo = { to: String(state), detail: typeof reason === 'string' ? reason : '' };
    return this.mutate(
      id,
      revision,
      'STAFF_' + state,
      async (s, m) => {
        const y = this.youth(s, youthId);
        if (y.state === 'DRAFT') throw new BadRequestException('Dossier non envoyé');
        audit.from = y.state;
        y.state = state as YouthDossier['state'];
        y.correction = typeof reason === 'string' ? reason.slice(0, 500) : '';
        if (y.participantId)
          await m.getRepository(Participant).update(y.participantId, {
            status:
              state === 'CONFIRMED'
                ? ParticipantRegistrationStatus.CONFIRMED
                : ParticipantRegistrationStatus.PENDING,
          });
        // Un participant animateur validé reçoit le rôle ANIMATOR si sa fiche bénévole a un compte.
        if (y.participantId && state === 'CONFIRMED')
          await m.query(
            `INSERT INTO user_roles (user_id, role_id)
             SELECT v.user_id, r.id FROM participants p
             JOIN volunteers v ON v.id = p.volunteer_id AND v.user_id IS NOT NULL
             JOIN roles r ON r.code = 'ANIMATOR'
             WHERE p.id = $1 AND p.type = 'ANIMATEUR' ON CONFLICT DO NOTHING`,
            [y.participantId],
          );
      },
      youthId,
      actor,
      audit,
    );
  }
  async configure(raw: unknown) {
    const p = plainObject(raw);
    if (Object.keys(p).some((k) => !Object.prototype.hasOwnProperty.call(DEFAULT_FAMILY_RULES, k)))
      throw new BadRequestException('Règle inconnue');
    const rules = { ...DEFAULT_FAMILY_RULES, ...p, healthMode: 'PAPER' } as FamilyRules;
    if (
      typeof rules.registrationOpen !== 'boolean' ||
      typeof rules.ageReferenceDate !== 'string' ||
      (rules.ageReferenceDate && ageOn(rules.ageReferenceDate, rules.ageReferenceDate) !== 0) ||
      typeof rules.healthNotice !== 'string' ||
      typeof rules.finalDeclaration !== 'string' ||
      !rules.finalDeclaration.trim() ||
      !Array.isArray(rules.templates) ||
      rules.templates.length > 20 ||
      [rules.minAge, rules.maxAge].some(
        (v) => v !== null && (!Number.isInteger(v) || v < 0 || v > 120),
      ) ||
      (rules.minAge !== null && rules.maxAge !== null && rules.minAge > rules.maxAge)
    )
      throw new BadRequestException('Règles invalides');
    const seen = new Set<string>();
    for (const t of rules.templates) {
      if (
        !t ||
        typeof t !== 'object' ||
        ['id', 'title', 'version'].some(
          (k) =>
            typeof t[k as keyof typeof t] !== 'string' ||
            !String(t[k as keyof typeof t]).trim() ||
            String(t[k as keyof typeof t]).length > 180,
        ) ||
        typeof t.text !== 'string' ||
        !t.text.trim() ||
        t.text.length > 30000 ||
        typeof t.enabled !== 'boolean' ||
        typeof t.required !== 'boolean' ||
        seen.has(t.id)
      )
        throw new BadRequestException('Modèle invalide');
      seen.add(t.id);
    }
    const previous = await this.rules();
    for (const t of rules.templates) {
      const old = previous.templates.find((v) => v.id === t.id && v.version === t.version);
      if (old && old.text !== t.text)
        throw new BadRequestException('Un texte modifié doit porter une nouvelle version.');
    }
    if (rules.registrationOpen && !rules.ageReferenceDate)
      throw new BadRequestException('Fixez la date de référence des âges avant ouverture.');
    await this.db.query(
      'INSERT INTO registration_settings(id,rules) VALUES(1,$1) ON CONFLICT(id) DO UPDATE SET rules=excluded.rules',
      [rules],
    );
    return this.rules();
  }
}
