import { describe, expect, it, vi } from 'vitest';
import { RgpdAuditAction, RgpdDataCategory } from '../entities';
import { RgpdSubscriber } from './rgpd.subscriber';

function build(userId: number | null = 3) {
  const audit = { recordEvent: vi.fn(async (payload) => ({ id: 1, ...payload })) };
  const alerts = { evaluateEvent: vi.fn(async () => undefined) };
  const context = { getUserId: vi.fn(() => userId) };
  const subscriber = new RgpdSubscriber(
    { subscribers: [] } as never,
    audit as never,
    alerts as never,
    context as never,
  );
  return { subscriber, audit, alerts };
}

const metadata = (tableName: string) => ({ tableName }) as never;

describe('RgpdSubscriber', () => {
  it("journalise une création avec l'auteur, la catégorie et l'identifiant", async () => {
    const { subscriber, audit } = build();
    await subscriber.afterInsert({ metadata: metadata('participants'), entity: { id: 4 } } as never);
    expect(audit.recordEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 3,
        action: RgpdAuditAction.CREATE,
        category: RgpdDataCategory.PARTICIPANTS,
        entityType: 'participants',
        entityId: 4,
      }),
    );
  });

  it('cite les champs modifiés sans leurs valeurs et masque mots de passe et jetons', async () => {
    const { subscriber, audit } = build();
    await subscriber.afterUpdate({
      metadata: metadata('participant_health'),
      entity: { id: 9, allergies: 'secret' },
      updatedColumns: [{ propertyName: 'allergies' }, { propertyName: 'passwordHash' }],
    } as never);
    const payload = audit.recordEvent.mock.calls[0][0];
    expect(payload.detail).toBe('Champs modifiés : allergies');
    expect(payload.detail).not.toContain('secret');
    expect(payload.category).toBe(RgpdDataCategory.SANTE);
  });

  it("signale une modification directe (sans identifiant) et garde les noms de champs", async () => {
    const { subscriber, audit } = build();
    await subscriber.afterUpdate({ metadata: metadata('host_families'), entity: { city: 'x', phone: 'y' }, updatedColumns: [] } as never);
    const payload = audit.recordEvent.mock.calls[0][0];
    expect(payload.entityId).toBeNull();
    expect(payload.detail).toContain('Champs modifiés : city, phone');
    expect(payload.detail).toContain('élément non identifié');
  });

  it('journalise une suppression directe sans identifiant', async () => {
    const { subscriber, audit } = build();
    await subscriber.afterRemove({ metadata: metadata('volunteers') } as never);
    expect(audit.recordEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: RgpdAuditAction.DELETE, category: RgpdDataCategory.BENEVOLES, entityId: null }),
    );
  });

  it("n'écrit rien hors requête utilisateur ni pour les tables de journaux", async () => {
    const hors = build(null);
    await hors.subscriber.afterInsert({ metadata: metadata('participants'), entity: { id: 1 } } as never);
    expect(hors.audit.recordEvent).not.toHaveBeenCalled();
    const { subscriber, audit } = build();
    await subscriber.afterInsert({ metadata: metadata('rgpd_audit_events'), entity: { id: 1 } } as never);
    expect(audit.recordEvent).not.toHaveBeenCalled();
  });

  it("n'interrompt pas l'écriture métier si le journal échoue", async () => {
    const { subscriber, audit } = build();
    audit.recordEvent.mockRejectedValueOnce(new Error('base indisponible'));
    await expect(
      subscriber.afterInsert({ metadata: metadata('participants'), entity: { id: 1 } } as never),
    ).resolves.toBeUndefined();
  });
});
