import { HEALTH_STATUS_LABELS } from '@mej-allegria/shared';
import type { HealthSignal, HealthStatus } from '@mej-allegria/shared';

export interface HealthBoardRow {
  familyId: string;
  youthId: string;
  participantId?: number;
  name: string;
  age: number | null;
  branch: string;
  dioceseId: string;
  city: string;
  state: string;
  attested: boolean;
  updatedAt: string;
  status: HealthStatus;
  statusAt: string | null;
  statusBy: string | null;
  followUpBy: string | null;
  assignee: string | null;
  signals: HealthSignal[];
  groupIds: number[];
  notes: number;
  openRequests: number;
  bulkOk: boolean;
}
export interface HealthGroup {
  id: number;
  name: string;
  preset: boolean;
  signal: HealthSignal | null;
}
export interface HealthBoard {
  rows: HealthBoardRow[];
  groups: HealthGroup[];
  staff: string[];
  me: string;
}
export interface HealthFilters {
  q: string;
  assignee: string;
  signal: string;
  group: string;
  status: string;
  attestation: boolean;
  sort: 'priority' | 'name' | 'recent';
}
export const EMPTY_HEALTH_FILTERS: HealthFilters = {
  q: '',
  assignee: '',
  signal: '',
  group: '',
  status: '',
  attestation: false,
  sort: 'priority',
};
export type HealthView = 'list' | 'kanban' | 'queue';
export const HEALTH_VIEWS: { id: HealthView; label: string; icon: string }[] = [
  { id: 'list', label: 'Liste', icon: '☰' },
  { id: 'kanban', label: 'Tableau par signaux', icon: '▥' },
  { id: 'queue', label: 'File', icon: '▶' },
];
export const HEALTH_VIEW_KEY = 'health.view';
export const HEALTH_HIDE_SIGNALS_KEY = 'health.hideSignals';
export const QUEUE_STATUS = 'QUEUE';
export const KANBAN_COLUMNS: { id: HealthStatus; label: string }[] = [
  { id: 'TO_REVIEW', label: HEALTH_STATUS_LABELS.TO_REVIEW },
  { id: 'INFO_REQUESTED', label: HEALTH_STATUS_LABELS.INFO_REQUESTED },
  { id: 'FOLLOW_UP', label: HEALTH_STATUS_LABELS.FOLLOW_UP },
  { id: 'VALIDATED', label: HEALTH_STATUS_LABELS.VALIDATED },
];

export const rowKey = (r: { familyId: string; youthId: string }) => r.familyId + '/' + r.youthId;
export const displayName = (email: string) => email.split('@')[0].replace(/[._-]+/g, ' ');
export const initials = (email: string) =>
  displayName(email)
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('') || '?';
export function statusTone(s: HealthStatus): 'warn' | 'info' | 'danger' | 'ok' {
  return s === 'TO_REVIEW' ? 'warn' : s === 'INFO_REQUESTED' ? 'info' : s === 'FOLLOW_UP' ? 'danger' : 'ok';
}
export const isQueue = (r: HealthBoardRow) => r.status === 'TO_REVIEW' || r.status === 'INFO_REQUESTED';

export function filterRows(rows: HealthBoardRow[], f: HealthFilters, me: string): HealthBoardRow[] {
  const q = f.q.trim().toLowerCase();
  return rows.filter((r) => {
    if (q && !r.name.toLowerCase().includes(q) && !r.city.toLowerCase().includes(q)) return false;
    if (f.assignee === 'me' ? r.assignee?.toLowerCase() !== me.toLowerCase() : f.assignee === 'none' ? !!r.assignee : f.assignee ? r.assignee !== f.assignee : false) return false;
    if (f.signal === 'NONE' ? r.signals.length > 0 : f.signal ? !r.signals.includes(f.signal as HealthSignal) : false) return false;
    if (f.group === 'none' ? r.groupIds.length > 0 : f.group ? !r.groupIds.includes(Number(f.group)) : false) return false;
    if (f.status === QUEUE_STATUS ? !isQueue(r) : f.status ? r.status !== f.status : false) return false;
    if (f.attestation && r.attested) return false;
    return true;
  });
}

/** « Problèmes d'abord » : à traiter avant validés, puis le plus de signaux, puis attestation manquante. */
export function sortRows(rows: HealthBoardRow[], sort: HealthFilters['sort']): HealthBoardRow[] {
  const out = [...rows];
  const byName = (a: HealthBoardRow, b: HealthBoardRow) => a.name.localeCompare(b.name, 'fr');
  if (sort === 'name') return out.sort(byName);
  if (sort === 'recent') return out.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '') || byName(a, b));
  const weight = (r: HealthBoardRow) =>
    (r.status === 'VALIDATED' ? 0 : 1000) + (r.status === 'FOLLOW_UP' ? -200 : 0) + r.signals.length * 10 + (r.attested ? 0 : 5);
  return out.sort((a, b) => weight(b) - weight(a) || byName(a, b));
}

export function healthCounts(rows: HealthBoardRow[]) {
  const n = (p: (r: HealthBoardRow) => boolean) => rows.filter(p).length;
  return {
    all: rows.length,
    toReview: n((r) => r.status === 'TO_REVIEW'),
    infoRequested: n((r) => r.status === 'INFO_REQUESTED'),
    followUp: n((r) => r.status === 'FOLLOW_UP'),
    validated: n((r) => r.status === 'VALIDATED'),
    queue: n(isQueue),
    missingAttestation: n((r) => !r.attested),
    bulk: n((r) => r.bulkOk),
  };
}

export function activeFilterCount(f: HealthFilters): number {
  return [f.q, f.assignee, f.signal, f.group, f.status].filter(Boolean).length + (f.attestation ? 1 : 0);
}

/** Dossier suivant ou précédent dans la file, en restant dans les bornes. */
export function neighbour(rows: HealthBoardRow[], key: string | null, delta: 1 | -1): HealthBoardRow | null {
  if (!rows.length) return null;
  const i = rows.findIndex((r) => rowKey(r) === key);
  const next = i < 0 ? 0 : Math.min(rows.length - 1, Math.max(0, i + delta));
  return rows[next];
}
