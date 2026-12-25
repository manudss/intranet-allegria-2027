import 'reflect-metadata';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { firstValueFrom, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import {
  NotifyVolunteerMailingMutation,
  VolunteerMailingMutationInterceptor,
} from './volunteer-mailing-mutation.interceptor';

class FixtureController {
  @NotifyVolunteerMailingMutation('team-structure')
  createTeam() {
    return { id: 50 };
  }

  @NotifyVolunteerMailingMutation('membership')
  removeMembership() {
    return { deleted: true };
  }

  read() {
    return [];
  }
}
const context = (handler: keyof FixtureController) =>
  ({ getHandler: () => FixtureController.prototype[handler] }) as ExecutionContext;

describe('Signal de synchronisation après écriture des équipes bénévoles', () => {
  it('est inactif sans fournisseur et ne fait aucune requête réseau', async () => {
    const instance = new VolunteerMailingMutationInterceptor(new Reflector());
    const output = { id: 50 };
    await expect(
      firstValueFrom(instance.intercept(context('createTeam'), { handle: () => of(output) })),
    ).resolves.toBe(output);
  });

  it('signale les mutations réussies sans données personnelles ou identifiant ; ignore lecture et échec', async () => {
    const markDirty = vi.fn().mockResolvedValue(undefined);
    const instance = new VolunteerMailingMutationInterceptor(new Reflector(), { markDirty });
    const fail = new Error('Écriture refusée');
    await expect(
      firstValueFrom(
        instance.intercept(context('createTeam'), {
          handle: () => throwError(() => fail),
        }),
      ),
    ).rejects.toBe(fail);
    await firstValueFrom(instance.intercept(context('read'), { handle: () => of([]) }));
    expect(markDirty).not.toHaveBeenCalled();
    for (const handler of ['createTeam', 'removeMembership'] as const) {
      await firstValueFrom(instance.intercept(context(handler), { handle: () => of({ id: 50 }) }));
    }
    expect(markDirty.mock.calls).toEqual([['team-structure'], ['membership']]);
  });

  it('laisse réussie la réponse d’une écriture déjà validée si le signal échoue', async () => {
    const instance = new VolunteerMailingMutationInterceptor(new Reflector(), {
      markDirty: vi.fn().mockRejectedValue(new Error('notification indisponible')),
    });
    const output = { deleted: true };
    await expect(
      firstValueFrom(
        instance.intercept(context('removeMembership'), {
          handle: () => of(output),
        }),
      ),
    ).resolves.toBe(output);
  });
});
