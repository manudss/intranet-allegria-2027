import type { RegistrationQuery, RegistrationStaffRow } from '../../models/models';

export type RegistrationView = 'list' | 'kanban' | 'queue';
export const VIEW_KEY = 'alegria-family-registrations-view';
export const VIEWS: { id: RegistrationView; label: string; icon: string }[] = [
  { id: 'list', label: 'Liste', icon: '☰' },
  { id: 'kanban', label: 'Kanban', icon: '▦' },
  { id: 'queue', label: 'File de traitement', icon: '▶' },
];

export const STATE_LABELS: Record<string, string> = {
  DRAFT: 'À compléter',
  SUBMITTED: 'En vérification',
  CORRECTION: 'Correction demandée',
  VALIDATED: 'Dossier validé',
  CONFIRMED: 'Participation confirmée',
  REFUSED: 'Participation refusée',
  CANCELLED: 'Annulée',
};
/** Colonnes du kanban : un statut par colonne, les refus et annulations regroupés en dernier. */
export const KANBAN_COLUMNS: { id: string; label: string; states: string }[] = [
  { id: 'DRAFT', label: 'À compléter', states: 'DRAFT' },
  { id: 'SUBMITTED', label: 'En vérification', states: 'SUBMITTED' },
  { id: 'CORRECTION', label: 'Correction demandée', states: 'CORRECTION' },
  { id: 'VALIDATED', label: 'Validés', states: 'VALIDATED' },
  { id: 'CONFIRMED', label: 'Confirmés', states: 'CONFIRMED' },
  { id: 'REFUSED', label: 'Refusés', states: 'REFUSED,CANCELLED' },
];
/** Décisions possibles depuis le glisser-déposer ou le menu : jamais un retour vers brouillon ou envoyé. */
export const DECISIONS: Record<string, { label: string; needsReason: boolean }> = {
  VALIDATED: { label: 'Valider le dossier', needsReason: false },
  CONFIRMED: { label: 'Confirmer la participation', needsReason: false },
  CORRECTION: { label: 'Demander une correction', needsReason: true },
  REFUSED: { label: 'Refuser la participation', needsReason: false },
};
/** Statuts à traiter par une personne du staff : sert la file de traitement. */
export const QUEUE_STATES = 'SUBMITTED,CORRECTION';

export const ACTION_LABELS: Record<string, string> = {
  STAFF_VALIDATED: 'Dossier validé',
  STAFF_CONFIRMED: 'Participation confirmée',
  STAFF_CORRECTION: 'Correction demandée',
  STAFF_REFUSED: 'Participation refusée',
  STAFF_CANCELLED: 'Dossier annulé',
  STAFF_ASSIGN: 'Assignation',
  STAFF_NOTE: 'Note interne',
  STAFF_OPEN: 'Dossier ouvert',
  STAFF_EXPORT: 'Export CSV',
};
export const actionLabel = (action: string) => ACTION_LABELS[action] ?? action;

export const stateLabel = (s: string) => STATE_LABELS[s] ?? s;
export const stateTone = (s: string) =>
  ({ DRAFT: 'neutral', SUBMITTED: 'warn', CORRECTION: 'danger', VALIDATED: 'ok', CONFIRMED: 'info' })[s] ?? 'neutral';
export const rowKey = (r: { familyId: string; youthId: string }) => r.familyId + '/' + r.youthId;

/** « marie.durand@x.fr » devient « MD », « marie@x.fr » devient « MA ». */
export function initials(email: string | null): string {
  if (!email) return '–';
  const local = email.split('@')[0].split(/[._-]+/).filter(Boolean);
  const letters = local.length > 1 ? local[0][0] + local[1][0] : (local[0] ?? '?').slice(0, 2);
  return letters.toUpperCase();
}
export const displayName = (email: string | null) =>
  email ? email.split('@')[0].split(/[._-]+/).filter(Boolean).map((p) => p[0].toUpperCase() + p.slice(1)).join(' ') : 'Non assigné';

/** Un dossier sans pièce obligatoire signée est « incomplet » : à relancer plutôt qu'à examiner. */
export const isIncomplete = (r: RegistrationStaffRow) => r.signed < r.required;
/** Seuls les dossiers envoyés peuvent être décidés (un brouillon appartient encore à la famille). */
export const canDecide = (r: RegistrationStaffRow) => r.state !== 'DRAFT';
export const decisionsFor = (r: RegistrationStaffRow): string[] =>
  r.state === 'DRAFT' ? [] : Object.keys(DECISIONS).filter((d) => d !== r.state);

/** Filtres communs aux trois vues : changer de vue les conserve. */
export interface RegistrationFilters {
  q: string;
  state: string;
  assignee: string;
  diocese: string;
  branch: string;
  incomplete: boolean;
  sort: string;
}
export const EMPTY_FILTERS: RegistrationFilters = {
  q: '',
  state: '',
  assignee: '',
  diocese: '',
  branch: '',
  incomplete: false,
  sort: 'priority',
};
export function toQuery(f: RegistrationFilters, extra: Partial<RegistrationQuery> = {}): RegistrationQuery {
  return {
    q: f.q.trim() || undefined,
    state: f.state || undefined,
    assignee: f.assignee || undefined,
    diocese: f.diocese || undefined,
    branch: f.branch || undefined,
    incomplete: f.incomplete ? '1' : undefined,
    sort: f.sort,
    ...extra,
  };
}
export const activeFilterCount = (f: RegistrationFilters) =>
  [f.q.trim(), f.assignee, f.diocese, f.branch, f.incomplete ? '1' : ''].filter(Boolean).length;

/** Dossier suivant ou précédent dans la file, en restant sur place aux extrémités. */
export function neighbour(rows: RegistrationStaffRow[], current: string | null, step: 1 | -1): RegistrationStaffRow | null {
  if (!rows.length) return null;
  const i = rows.findIndex((r) => rowKey(r) === current);
  if (i < 0) return rows[0];
  return rows[Math.min(Math.max(i + step, 0), rows.length - 1)];
}
/** Après une décision, la file avance vers le dossier qui suivait, sinon celui d'avant. */
export function afterDecision(rows: RegistrationStaffRow[], decided: string): RegistrationStaffRow | null {
  const i = rows.findIndex((r) => rowKey(r) === decided);
  const rest = rows.filter((r) => rowKey(r) !== decided);
  return rest[Math.min(Math.max(i, 0), rest.length - 1)] ?? null;
}
/** Raccourcis V, C, R de la file : ignorés quand on tape dans un champ ou avec une touche de contrôle. */
export function shortcutDecision(ev: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; target?: unknown }): string | null {
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return null;
  const tag = ((ev.target as { tagName?: string } | null)?.tagName ?? '').toUpperCase();
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || (ev.target as { isContentEditable?: boolean } | null)?.isContentEditable) return null;
  return ({ v: 'VALIDATED', c: 'CORRECTION', r: 'REFUSED' } as Record<string, string>)[ev.key.toLowerCase()] ?? null;
}

export const SAVED_KEY = 'alegria-family-registrations-saved-views';
export interface SavedView {
  name: string;
  filters: RegistrationFilters;
}
/** Vues enregistrées sur cet appareil (maximum 12), tolérantes à un stockage absent ou abîmé. */
export function readSavedViews(store: Pick<Storage, 'getItem'> = localStorage): SavedView[] {
  try {
    const raw = JSON.parse(store.getItem(SAVED_KEY) ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((v) => v && typeof v.name === 'string' && v.name.trim() && v.filters && typeof v.filters === 'object')
      .slice(0, 12)
      .map((v) => ({ name: String(v.name).trim().slice(0, 40), filters: { ...EMPTY_FILTERS, ...v.filters } }));
  } catch {
    return [];
  }
}
export function withSavedView(list: SavedView[], name: string, filters: RegistrationFilters): SavedView[] {
  const n = name.trim().slice(0, 40);
  if (!n) return list;
  return [...list.filter((v) => v.name.toLowerCase() !== n.toLowerCase()), { name: n, filters: { ...filters } }].slice(-12);
}
export function withoutSavedView(list: SavedView[], name: string): SavedView[] {
  return list.filter((v) => v.name !== name);
}
