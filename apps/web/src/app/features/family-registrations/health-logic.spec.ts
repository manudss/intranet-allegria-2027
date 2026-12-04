import { describe, expect, it } from 'vitest';
import { EMPTY_HEALTH_FILTERS, filterRows, healthCounts, initials, neighbour, rowKey, sortRows } from './health-logic';
import type { HealthBoardRow } from './health-logic';

const row = (over: Partial<HealthBoardRow>): HealthBoardRow => ({
  familyId: 'f', youthId: 'y', name: 'Dupont', age: 14, branch: 'TA', dioceseId: '', city: 'Lyon', state: 'SUBMITTED',
  attested: true, updatedAt: '2026-11-01', status: 'TO_REVIEW', statusAt: null, statusBy: null, followUpBy: null,
  assignee: null, signals: [], groupIds: [], notes: 0, openRequests: 0, bulkOk: false, ...over,
});
const rows = [
  row({ youthId: '1', name: 'Alpha', bulkOk: true }),
  row({ youthId: '2', name: 'Bravo', signals: ['ALLERGY', 'TREATMENT'], assignee: 'a@x.test' }),
  row({ youthId: '3', name: 'Charlie', status: 'FOLLOW_UP', signals: ['ALLERGY'], groupIds: [7] }),
  row({ youthId: '4', name: 'Delta', status: 'VALIDATED', attested: false }),
];

describe('logique de la page santé', () => {
  it('compte par statut, lot et attestation manquante', () => {
    expect(healthCounts(rows)).toMatchObject({ all: 4, toReview: 2, followUp: 1, validated: 1, queue: 2, missingAttestation: 1, bulk: 1 });
  });
  it('filtre par signal, groupe de suivi, assignation et statut', () => {
    const f = EMPTY_HEALTH_FILTERS;
    expect(filterRows(rows, { ...f, signal: 'ALLERGY' }, 'me@x.test').map((r) => r.name)).toEqual(['Bravo', 'Charlie']);
    expect(filterRows(rows, { ...f, signal: 'NONE' }, 'me@x.test').map((r) => r.name)).toEqual(['Alpha', 'Delta']);
    expect(filterRows(rows, { ...f, group: '7' }, 'me@x.test').map((r) => r.name)).toEqual(['Charlie']);
    expect(filterRows(rows, { ...f, group: 'none' }, 'me@x.test')).toHaveLength(3);
    expect(filterRows(rows, { ...f, assignee: 'me' }, 'A@x.test').map((r) => r.name)).toEqual(['Bravo']);
    expect(filterRows(rows, { ...f, status: 'QUEUE' }, 'me').map((r) => r.name)).toEqual(['Alpha', 'Bravo']);
    expect(filterRows(rows, { ...f, attestation: true }, 'me').map((r) => r.name)).toEqual(['Delta']);
  });
  it('trie les problèmes d’abord', () => {
    expect(sortRows(rows, 'priority').map((r) => r.name)).toEqual(['Bravo', 'Alpha', 'Charlie', 'Delta']);
  });
  it('navigue dans la file sans sortir des bornes', () => {
    expect(neighbour(rows, rowKey(rows[0]), -1)).toBe(rows[0]);
    expect(neighbour(rows, rowKey(rows[0]), 1)).toBe(rows[1]);
    expect(neighbour(rows, rowKey(rows[3]), 1)).toBe(rows[3]);
    expect(neighbour([], null, 1)).toBeNull();
  });
  it('donne des initiales lisibles', () => {
    expect(initials('sonia.roux@example.test')).toBe('SR');
  });
});
