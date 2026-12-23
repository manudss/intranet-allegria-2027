import { demoEmail } from './demo-email';
import { randomUUID } from 'node:crypto';
import { DEFAULT_FAMILY_RULES, DIOCESES, EMPTY_CONTACT, newYouth } from '@mej-allegria/shared';
import type { FamilySpace, YouthDossier } from '@mej-allegria/shared';
import { registrationPdf } from '../../app/core/family-registration/registration-pdf';
import { digest } from '../../app/core/family-registration/family-registration.service';
import { DEMO_JPEG_BASE64, DEMO_PNG_BASE64 } from './demo-pieces.data';

/** Cas fictifs supplémentaires pour la page Inscriptions des familles (aucune personne réelle). */
export type PieceKind = 'pdf' | 'png' | 'jpeg';
export interface ScenarioPiece {
  name: string;
  kind: PieceKind;
  status: 'RECEIVED' | 'ACCEPTED' | 'CORRECTION';
  reason?: string;
}
export interface ScenarioCase {
  familyId: string;
  youthId: string;
  pieces: ScenarioPiece[];
  assignee: string | null;
  audit: { action: string; actor: string; from?: string; to?: string; detail?: string }[];
}
const ADMIN = demoEmail('admin');
const COORD = demoEmail('coordination');
const lyon = DIOCESES.find((d) => d.name === 'Lyon')?.id || DIOCESES[0].id;
const FIRST = ['Éloïse', 'Maël', 'Inès', 'Théo', 'Anaïs', 'Lucas', 'Manon', 'Hugo', 'Zoé', 'Léo', 'Clémence', 'Nathan', 'Lina', 'Jules', 'Rose', 'Tom', 'Alice', 'Paul', 'Sarah', 'Marius'];
const CITIES = ['Lyon', 'Villeurbanne', 'Grenoble', 'Annecy', 'Saint-Étienne', 'Valence'];
const BRANCHES = ['TA', 'TB', 'TC', 'TD'];

function youth(first: string, last: string, state: YouthDossier['state'], over: Partial<YouthDossier['identity']> = {}): YouthDossier {
  const y = newYouth(randomUUID(), 'Lyon');
  y.identity = { ...y.identity, firstName: first, lastName: last, dateOfBirth: '2012-05-01', sex: 'FEMALE', mejAgeGroup: 'TA', dioceseId: lyon, delegationId: '9901', legalCapacity: 'LEGAL', mejGroup: 'Groupe fictif', ...over };
  y.logistics.presence = 'FULL';
  y.state = state;
  if (state !== 'DRAFT') {
    y.submittedAt = new Date(Date.now() - 86400000 * (1 + (first.length % 9))).toISOString();
    y.currentPage = 5;
    y.simulation = 'SUCCESS';
    y.contactAtSubmission = { ...EMPTY_CONTACT, name: 'Parent ' + last, phone: '0600000000', city: 'Lyon' };
    y.signatures = [{ templateId: 'demo-autorisation', version: 'demo-1', digest: 'c'.repeat(64), signerName: 'Parent ' + last, capacity: 'LEGAL', signedAt: '2026-11-20T12:00:00Z' }];
    y.administrativeAtSubmission = structuredClone({ identity: y.identity, logistics: y.logistics, signatures: y.signatures, simulation: y.simulation, paperHealth: y.paperHealth, submittedAt: y.submittedAt, participantId: null });
  }
  return y;
}
function family(n: number, youths: YouthDossier[], contactName: string, extra: Partial<FamilySpace['contact']> = {}): FamilySpace {
  return {
    id: randomUUID(),
    email: `famille-demo-${n}@example.test`,
    contact: { ...EMPTY_CONTACT, name: contactName, phone: '0600000000', city: 'Lyon', emergencyName: 'Urgence FICTIF', emergencyPhone: '0600000001', ...extra },
    youths,
    revision: 0,
    updatedAt: new Date().toISOString(),
  };
}

/** Quinze situations nommées (une par cas utile à la vérification) puis du volume pour tester pagination, filtres et recherche. */
export function buildFamilyScenarios() {
  const families: FamilySpace[] = [];
  const cases: ScenarioCase[] = [];
  const add = (f: FamilySpace, y: YouthDossier, pieces: ScenarioPiece[], assignee: string | null, audit: ScenarioCase['audit'] = []) => {
    cases.push({ familyId: f.id, youthId: y.id, pieces, assignee, audit });
  };
  const named = (n: number, y: YouthDossier, parent: string, pieces: ScenarioPiece[], assignee: string | null, audit: ScenarioCase['audit'] = [], extra = {}) => {
    const f = family(n, [y], parent, extra);
    families.push(f);
    add(f, y, pieces, assignee, audit);
    return f;
  };

  // 1. Envoyé et complet, trois pièces de trois types, à vérifier.
  named(1, youth('Éloïse', 'Exemple fictif', 'SUBMITTED'), 'Parent Exemple fictif', [
    { name: 'Attestation-assurance-FICTIVE.pdf', kind: 'pdf', status: 'RECEIVED' },
    { name: 'Pièce-identité-FICTIVE.png', kind: 'png', status: 'RECEIVED' },
    { name: 'Justificatif-FICTIF.jpg', kind: 'jpeg', status: 'ACCEPTED' },
  ], ADMIN, [{ action: 'STAFF_ASSIGN', actor: COORD, detail: 'non assigné → ' + ADMIN }]);
  // 2. Envoyé mais incomplet : aucune pièce, aucune attestation, contacts vides.
  const incomplete = youth('Maël', 'Exemple fictif', 'SUBMITTED', { city: '', mejGroup: '' });
  incomplete.signatures = [];
  named(2, incomplete, 'Parent incomplet', [], null, [], { phone: '', emergencyName: '', emergencyPhone: '', city: '' });
  // 3. Correction demandée, pièce à redéposer, historique avec motif et note.
  named(3, youth('Inès', 'Exemple fictif', 'CORRECTION'), 'Parent Exemple fictif', [
    { name: 'Autorisation-parentale-FICTIVE.pdf', kind: 'pdf', status: 'CORRECTION', reason: 'Exemple fictif : la page 2 est illisible, merci de la redéposer.' },
  ], COORD, [
    { action: 'STAFF_ASSIGN', actor: ADMIN, detail: 'non assigné → ' + COORD },
    { action: 'STAFF_NOTE', actor: COORD, detail: 'Famille prévenue par téléphone (exemple fictif).' },
    { action: 'STAFF_CORRECTION', actor: COORD, from: 'SUBMITTED', to: 'CORRECTION', detail: 'Exemple fictif : pièce illisible.' },
  ]);
  // 4. Validé, toutes les pièces acceptées.
  named(4, youth('Théo', 'Exemple fictif', 'VALIDATED'), 'Parent Exemple fictif', [
    { name: 'Attestation-FICTIVE.pdf', kind: 'pdf', status: 'ACCEPTED' },
    { name: 'Pièce-identité-FICTIVE.png', kind: 'png', status: 'ACCEPTED' },
  ], ADMIN, [{ action: 'STAFF_VALIDATED', actor: ADMIN, from: 'SUBMITTED', to: 'VALIDATED' }]);
  // 5. Confirmé.
  named(5, youth('Anaïs', 'Exemple fictif', 'CONFIRMED'), 'Parent Exemple fictif', [{ name: 'Attestation-FICTIVE.pdf', kind: 'pdf', status: 'ACCEPTED' }], COORD, [
    { action: 'STAFF_VALIDATED', actor: COORD, from: 'SUBMITTED', to: 'VALIDATED' },
    { action: 'STAFF_CONFIRMED', actor: COORD, from: 'VALIDATED', to: 'CONFIRMED' },
  ]);
  // 6. Refusé avec motif dans le journal.
  named(6, youth('Lucas', 'Exemple fictif', 'REFUSED'), 'Parent Exemple fictif', [], null, [
    { action: 'STAFF_REFUSED', actor: ADMIN, from: 'SUBMITTED', to: 'REFUSED', detail: 'Exemple fictif : hors tranche d’âge de l’événement.' },
  ]);
  // 7. Annulé par la famille.
  named(7, youth('Manon', 'Exemple fictif', 'CANCELLED'), 'Parent Exemple fictif', [], null);
  // 8. Brouillon : appartient encore à la famille.
  named(8, youth('Hugo', 'Exemple fictif', 'DRAFT'), 'Parent Exemple fictif', [], null);
  // 9. Deux jeunes dans une même famille, accents et trait d'union, présence partielle, texte long.
  const a = youth('Zoé-Élise', 'D’Exemple-Fictif', 'SUBMITTED', { dioceseId: 'OTHER', otherDiocese: 'Diocèse fictif très long : pays, région et paroisse de démonstration', mejAgeGroup: 'TB', city: 'Saint-Étienne' });
  a.logistics = { presence: 'PARTIAL', accommodation: 'Hébergement fictif chez des proches\nArrivée le vendredi soir', notes: 'Note administrative fictive très longue. '.repeat(6) };
  const b = youth('Léo', 'D’Exemple-Fictif', 'SUBMITTED', { mejAgeGroup: 'TB', dioceseId: 'UNKNOWN' });
  const sib = family(9, [a, b], 'Parent D’Exemple-Fictif');
  families.push(sib);
  add(sib, a, [{ name: 'Attestation-FICTIVE.pdf', kind: 'pdf', status: 'RECEIVED' }, { name: 'Livret-de-famille-FICTIF.pdf', kind: 'pdf', status: 'ACCEPTED' }], null);
  add(sib, b, [{ name: 'Justificatif-FICTIF.jpg', kind: 'jpeg', status: 'RECEIVED' }], COORD);
  // 10. Attestation retirée, à renouveler.
  const w = youth('Clémence', 'Exemple fictif', 'SUBMITTED');
  w.signatures[0].withdrawnAt = '2026-11-21T09:00:00Z';
  named(10, w, 'Parent Exemple fictif', [{ name: 'Attestation-FICTIVE.pdf', kind: 'pdf', status: 'RECEIVED' }], null);

  // Volume : 40 dossiers, statuts, branches, villes et assignations variés.
  const states: YouthDossier['state'][] = ['SUBMITTED', 'SUBMITTED', 'CORRECTION', 'VALIDATED', 'CONFIRMED', 'DRAFT', 'SUBMITTED', 'REFUSED'];
  for (let i = 0; i < 40; i++) {
    const y = youth(FIRST[i % FIRST.length], `Volume-${String(i + 1).padStart(2, '0')} fictif`, states[i % states.length], { mejAgeGroup: BRANCHES[i % 4], city: CITIES[i % CITIES.length] });
    const assignee = i % 5 === 0 ? ADMIN : i % 7 === 0 ? COORD : null;
    named(20 + i, y, `Parent Volume-${i + 1}`, y.state === 'DRAFT' ? [] : [{ name: 'Attestation-FICTIVE.pdf', kind: 'pdf', status: i % 3 === 0 ? 'ACCEPTED' : 'RECEIVED' }], assignee);
  }
  return { families, cases, rules: DEFAULT_FAMILY_RULES };
}

/** Écrit les cas fictifs en base : familles, pièces (PDF, PNG, JPEG), assignations et historique. */
export async function seedFamilyScenarios(db: { query: (sql: string, params?: unknown[]) => Promise<unknown> }) {
  const { families, cases } = buildFamilyScenarios();
  const png = Buffer.from(DEMO_PNG_BASE64, 'base64');
  const jpeg = Buffer.from(DEMO_JPEG_BASE64, 'base64');
  const pdf = Buffer.from(await registrationPdf(['EXEMPLE FICTIF UNIQUEMENT', 'Pièce administrative de démonstration, sans donnée réelle.', 'Page de démonstration, aucune personne réelle.']));
  const content = { pdf: { mime: 'application/pdf', bytes: pdf }, png: { mime: 'image/png', bytes: png }, jpeg: { mime: 'image/jpeg', bytes: jpeg } };
  for (const f of families) await db.query('INSERT INTO registration_families(id,email,dossier) VALUES($1,$2,$3)', [f.id, f.email, f]);
  for (const c of cases) {
    for (const p of c.pieces) {
      const { mime, bytes } = content[p.kind];
      await db.query('INSERT INTO registration_documents(id,family_id,"youthId",name,mime,content,digest,status,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)', [randomUUID(), c.familyId, c.youthId, p.name, mime, bytes, digest(bytes), p.status, p.reason ?? '']);
    }
    if (c.assignee) await db.query('INSERT INTO registration_assignments(family_id,"youthId",assignee,"assignedBy") VALUES($1,$2,$3,$4)', [c.familyId, c.youthId, c.assignee, demoEmail('admin')]);
    for (const e of c.audit) await db.query('INSERT INTO registration_audit(family_id,"youthId",action,actor,"fromState","toState",detail) VALUES($1,$2,$3,$4,$5,$6,$7)', [c.familyId, c.youthId, e.action, e.actor, e.from ?? null, e.to ?? null, e.detail ?? '']);
  }
  return { families: families.length, dossiers: cases.length };
}
