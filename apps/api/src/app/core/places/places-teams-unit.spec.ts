import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { PlacesService } from './places.service';

function svc(teamExists = true) {
  const dataSource = { query: vi.fn(async () => []), transaction: vi.fn() };
  const places = { findOne: vi.fn(async () => ({ id: 1, name: 'Gymnase' })) };
  const teams = { createQueryBuilder: () => ({ where: () => ({ getCount: async () => (teamExists ? 1 : 0) }) }) };
  return { service: new PlacesService(places as never, {} as never, {} as never, teams as never, dataSource as never), dataSource };
}

describe('équipes du lieu : ajout/retrait unitaires (pas de remplacement d\'ensemble depuis un état ancien)', () => {
  it('ajout : un seul INSERT idempotent (ON CONFLICT DO NOTHING), sans DELETE ni transaction', async () => {
    const { service, dataSource } = svc();
    await service.addTeam(1, 4);
    expect(dataSource.query).toHaveBeenCalledTimes(1);
    const [sql, params] = dataSource.query.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain('ON CONFLICT');
    expect(sql).not.toContain('DELETE');
    expect(params).toEqual([1, 4]);
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });
  it('retrait : un seul DELETE ciblé sur (lieu, équipe)', async () => {
    const { service, dataSource } = svc();
    await service.removeTeam(1, 4);
    const [sql, params] = dataSource.query.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain('"volunteer_team_id" = $2');
    expect(params).toEqual([1, 4]);
  });
  it('équipe inconnue : 400 sans écriture', async () => {
    const { service, dataSource } = svc(false);
    await expect(service.addTeam(1, 99)).rejects.toBeInstanceOf(BadRequestException);
    expect(dataSource.query).not.toHaveBeenCalled();
  });
});
