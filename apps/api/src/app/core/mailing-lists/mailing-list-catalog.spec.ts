import { describe, expect, it } from 'vitest';
import {
  type MailingListConfig,
  defaultListPolicy,
  listConfigErrors,
  suggestedLocalPart,
  toListRule,
} from './mailing-list-catalog';
import { projectVolunteerLists, type VolunteerListSnapshot } from './volunteer-list-projection';

const commission = {
  localPart: 'alegria-logistique',
  policy: 'moderated-broadcast',
  audience: 'team-and-descendants',
  teamKind: 'COMMISSION' as const,
  managerKind: 'COMMISSION' as const,
  managerInChain: true,
};

describe('Configuration d’une liste', () => {
  it('accepte une diffusion de branche portée par une commission', () => {
    expect(listConfigErrors(commission)).toEqual([]);
  });

  it('refuse une audience hiérarchique sans politique de diffusion', () => {
    expect(listConfigErrors({ ...commission, policy: 'team-discussion' })).toContain(
      'politique-diffusion-requise',
    );
  });

  it('réserve l’audience de tous les bénévoles au COPIL', () => {
    expect(listConfigErrors({ ...commission, audience: 'all-volunteers' })).toContain(
      'audience-tous-reservee-au-copil',
    );
    expect(
      listConfigErrors({
        localPart: 'alegria-copil',
        policy: 'copil-broadcast',
        audience: 'all-volunteers',
        teamKind: 'COPIL',
        managerKind: 'COPIL',
        managerInChain: true,
      }),
    ).toEqual([]);
  });

  it('refuse un gestionnaire hors de la branche ou hors organigramme', () => {
    expect(listConfigErrors({ ...commission, managerInChain: false })).toContain(
      'gestionnaire-hors-branche',
    );
    expect(listConfigErrors({ ...commission, managerKind: 'TEAM' })).toContain(
      'gestionnaire-hors-organigramme',
    );
  });

  it('refuse un alias hors de l’espace géré et une valeur inconnue', () => {
    expect(listConfigErrors({ ...commission, localPart: 'logistique' })).toContain('alias-invalide');
    expect(listConfigErrors({ ...commission, policy: 'open-bar' })).toContain('politique-inconnue');
  });

  it('propose un réglage par nature de nœud et un alias dérivé du code', () => {
    expect(defaultListPolicy('COMMISSION')).toEqual({
      policy: 'moderated-broadcast',
      audience: 'team-and-descendants',
    });
    expect(defaultListPolicy('TEAM')).toEqual({ policy: 'team-discussion', audience: 'only-team' });
    expect(suggestedLocalPart('ANIMATION_LITURGIE')).toBe('alegria-animation-liturgie');
    expect(suggestedLocalPart('--')).toBe('alegria-liste');
  });
});

describe('Règle transmise à la projection', () => {
  const config: MailingListConfig = {
    id: 1,
    teamId: 11,
    localPart: 'alegria-logistique',
    policy: 'moderated-broadcast',
    audience: 'team-and-descendants',
    managerTeamId: 11,
    includeManagersInAudience: true,
    weeklyDigestEnabled: false,
    enabled: false,
  };
  const snapshot = (): VolunteerListSnapshot => ({
    date: '2027-10-31',
    teams: [
      { id: 10, parentTeamId: null, organizationKind: 'COPIL', isActive: true, name: 'COPIL' },
      {
        id: 11,
        parentTeamId: 10,
        organizationKind: 'COMMISSION',
        isActive: true,
        name: 'Logistique',
      },
      {
        id: 12,
        parentTeamId: 11,
        organizationKind: 'SUB_COMMISSION',
        isActive: true,
        name: 'Transport',
      },
    ],
    assignments: [
      { volunteerId: 21, volunteerTeamId: 11, startAt: null, endAt: null },
      { volunteerId: 22, volunteerTeamId: 12, startAt: null, endAt: null },
    ],
    volunteers: [
      { volunteerId: 21, verifiedAddress: 'responsable@example.test' },
      { volunteerId: 22, verifiedAddress: 'membre@example.test' },
    ],
    rules: [toListRule(config, 'alegria-logistique@listes.example')],
    preferences: [],
  });

  it('écrit à la commission et à ses sous-commissions', () => {
    const [result] = projectVolunteerLists(snapshot());
    expect(result.ready).toBe(true);
    if (!result.ready) return;
    expect(result.spec.recipients.map((r) => r.email).sort()).toEqual([
      'membre@example.test',
      'responsable@example.test',
    ]);
    expect(result.spec.managers).toEqual(['responsable@example.test']);
    expect(result.spec.policy).toBe('moderated-broadcast');
  });

  it('bloque la liste quand le gestionnaire sort de l’audience', () => {
    const input = snapshot();
    const [result] = projectVolunteerLists({
      ...input,
      rules: [{ ...toListRule(config, 'alegria-logistique@listes.example'), audience: 'only-team' }],
      assignments: [{ volunteerId: 22, volunteerTeamId: 12, startAt: null, endAt: null }],
    });
    expect(result.ready).toBe(false);
  });
});
