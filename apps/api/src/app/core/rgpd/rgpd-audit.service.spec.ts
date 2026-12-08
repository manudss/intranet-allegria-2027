import { describe, expect, it, vi } from 'vitest';
import { RgpdAuditAction, RgpdDataCategory } from '../entities';
import { RGPD_DEFAULT_RETENTION_DAYS, RgpdAuditService } from './rgpd-audit.service';

function buildQueryBuilder(result: [unknown[], number]) {
  return {
    leftJoinAndSelect: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockReturnThis(),
    addOrderBy: vi.fn().mockReturnThis(),
    andWhere: vi.fn().mockReturnThis(),
    skip: vi.fn().mockReturnThis(),
    take: vi.fn().mockReturnThis(),
    getManyAndCount: vi.fn().mockResolvedValue(result),
    getMany: vi.fn().mockResolvedValue(result[0]),
  };
}

function buildService(qb: unknown, retentionDays?: string) {
  const repository = {
    create: vi.fn((payload) => payload),
    save: vi.fn(async (payload) => ({ id: 1, ...payload })),
    createQueryBuilder: vi.fn(() => qb),
  };
  const configService = {
    get: vi.fn((key: string) => (key === 'RGPD_AUDIT_RETENTION_DAYS' ? retentionDays : undefined)),
  };
  const service = new RgpdAuditService(repository as never, configService as never);
  return { service, repository };
}

describe('RgpdAuditService', () => {
  it('applique pagination et tous les filtres', async () => {
    const qb = buildQueryBuilder([[{ id: 1 }], 1]);
    const { service } = buildService(qb);
    const result = await service.search({
      limit: '10',
      offset: '20',
      userId: '3',
      action: RgpdAuditAction.VIEW,
      category: RgpdDataCategory.SANTE,
      entityType: 'participant_health',
      entityId: '1284',
      q: 'dossier',
      from: '2027-07-20T00:00:00.000Z',
      to: '2027-07-27T23:59:59.999Z',
    });
    expect(result.total).toBe(1);
    expect(qb.skip).toHaveBeenCalledWith(20);
    expect(qb.take).toHaveBeenCalledWith(10);
    expect(qb.andWhere).toHaveBeenCalledTimes(8);
    expect(result.retentionDays).toBe(RGPD_DEFAULT_RETENTION_DAYS);
  });

  it("la durée de conservation est configurable et vaut 6 mois par défaut", () => {
    const { service: byDefault } = buildService(buildQueryBuilder([[], 0]), undefined);
    expect(byDefault.retentionDays).toBe(183);
    const { service: custom } = buildService(buildQueryBuilder([[], 0]), '92');
    expect(custom.retentionDays).toBe(92);
    const { service: invalid } = buildService(buildQueryBuilder([[], 0]), 'abc');
    expect(invalid.retentionDays).toBe(RGPD_DEFAULT_RETENTION_DAYS);
  });

  it("exporte un CSV échappé avec l'identité de l'utilisateur", async () => {
    const row = {
      createdAt: new Date('2027-07-20T12:00:00.000Z'),
      user: { email: 'coordination@allegria.local' },
      action: RgpdAuditAction.UPDATE,
      category: RgpdDataCategory.PARTICIPANTS,
      entityType: 'participants',
      entityId: 12,
      detail: 'Champs modifiés : "adresse"',
    };
    const qb = buildQueryBuilder([[row], 1]);
    const { service } = buildService(qb);
    const csv = await service.exportCsv({});
    const lines = csv.split('\n');
    expect(lines[0]).toBe('horodatage;utilisateur;action;categorie;element;detail');
    expect(lines[1]).toContain('"coordination@allegria.local"');
    expect(lines[1]).toContain('"participants#12"');
    expect(lines[1]).toContain('""adresse""');
  });
});
