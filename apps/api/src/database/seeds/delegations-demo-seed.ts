import type { DataSource } from 'typeorm';
import { Group } from '../../app/core/entities/group.entity';
import { CATALOGUE_DELEGATIONS, SANS_DELEGATION } from './delegations-catalog';

export function delegationDemoRows() {
  return [...CATALOGUE_DELEGATIONS.map((entry, i) => ({
    name: entry.name, diocese: entry.diocese,
    arrivalDatetime: new Date(i % 2 === 0 ? '2027-10-31T08:00:00.000Z' : '2027-10-30T18:00:00.000Z'),
    departureDatetime: new Date(i % 2 === 0 ? '2027-11-03T17:30:00.000Z' : '2027-11-02T17:30:00.000Z'),
    notes: null as string | null,
  })), {
    name: SANS_DELEGATION.name, diocese: SANS_DELEGATION.diocese,
    arrivalDatetime: new Date('2027-10-31T08:00:00.000Z'), departureDatetime: new Date('2027-11-03T17:30:00.000Z'),
    notes: 'Personnes non rattachées : les coordinateurs les répartissent.',
  }];
}

/** Called only after the entrypoint has proved its target or reset its disposable fixture. */
export async function insertDelegationsDemo(dataSource: Pick<DataSource, 'getRepository'>): Promise<Group[]> {
  const repository = dataSource.getRepository(Group);
  return repository.save(delegationDemoRows().map((entry) => repository.create(entry)), { chunk: 200 });
}
