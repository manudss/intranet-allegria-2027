import { TestBed } from '@angular/core/testing';
import { POLYMORPHEUS_CONTEXT } from '@taiga-ui/polymorpheus';
import { describe, expect, it, vi } from 'vitest';
import { VolunteerTeam } from '../../models/models';

type Commission = NonNullable<VolunteerTeam['commission']>;
import { TeamSelectionDialogComponent } from './team-selection-dialog.component';

const mkCommission = (id: number, name: string): Commission => ({
  id,
  code: name.toUpperCase(),
  name,
  kind: 'COMMISSION',
});

const mkTeam = (id: number, name: string, commission?: Commission | null): VolunteerTeam => ({
  id,
  name,
  code: name.toUpperCase(),
  description: null,
  isActive: true,
  createdAt: '2027-07-01T00:00:00.000Z',
  updatedAt: '2027-07-01T00:00:00.000Z',
  ...(commission !== undefined ? { commission } : {}),
});

const teams = [mkTeam(1, 'Accueil'), mkTeam(2, 'Bar'), mkTeam(3, 'Cuisine')];

async function makeDialog(opts: {
  selected?: readonly number[] | null;
  myTeamIds?: number[];
  teams?: VolunteerTeam[];
}) {
  const completeWith = vi.fn();
  await TestBed.configureTestingModule({
    imports: [TeamSelectionDialogComponent],
    providers: [
      {
        provide: POLYMORPHEUS_CONTEXT,
        useValue: {
          data: {
            teams: opts.teams ?? teams,
            selected: opts.selected ?? null,
            myTeamIds: opts.myTeamIds ?? [],
          },
          completeWith,
        },
      },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(TeamSelectionDialogComponent);
  fixture.detectChanges();
  return { fixture, completeWith };
}

describe('TeamSelectionDialogComponent', () => {
  it('« null » (toutes) pré-coche toutes les équipes et revalide en null', async () => {
    const { fixture, completeWith } = await makeDialog({});
    expect(fixture.componentInstance.working().size).toBe(3);
    fixture.componentInstance.validate();
    expect(completeWith).toHaveBeenCalledWith(null);
  });

  it('« Tout décocher » vide la sélection, validée comme liste vide', async () => {
    const { fixture, completeWith } = await makeDialog({});
    fixture.componentInstance.checkAll(false);
    expect(fixture.componentInstance.working().size).toBe(0);
    fixture.componentInstance.validate();
    expect(completeWith).toHaveBeenCalledWith([]);
  });

  it('la recherche filtre par nom ou code', async () => {
    const { fixture } = await makeDialog({});
    fixture.componentInstance.query.set('cui');
    expect(fixture.componentInstance.filteredTeams().map((team) => team.id)).toEqual([3]);
    fixture.componentInstance.query.set('BAR');
    expect(fixture.componentInstance.filteredTeams().map((team) => team.id)).toEqual([2]);
  });

  it('« ★ Mes équipes » ne coche que les équipes de la personne', async () => {
    const { fixture, completeWith } = await makeDialog({ myTeamIds: [1, 3] });
    fixture.componentInstance.checkMine();
    fixture.componentInstance.validate();
    expect(completeWith).toHaveBeenCalledWith([1, 3]);
  });

  it('cocher puis décocher une équipe la retire du résultat', async () => {
    const { fixture, completeWith } = await makeDialog({ selected: [1] });
    fixture.componentInstance.toggle(2);
    fixture.componentInstance.toggle(1);
    fixture.componentInstance.validate();
    expect(completeWith).toHaveBeenCalledWith([2]);
  });

  it('les équipes sont groupées par commission', async () => {
    const accueil = mkCommission(1, 'Accueil et badges');
    const restauration = mkCommission(2, 'Restauration');
    const typed = [
      mkTeam(11, 'Bar', restauration),
      mkTeam(12, 'Accueil', accueil),
      mkTeam(13, 'Cuisine', restauration),
      mkTeam(14, 'Flottante', null),
    ];
    const { fixture } = await makeDialog({ teams: typed });
    const groups = fixture.componentInstance.filteredGroups();
    expect(groups.map((g) => g.label)).toEqual([
      'Accueil et badges',
      'Restauration',
      'Sans commission',
    ]);
    expect(groups[1].teams.map((t) => t.id)).toEqual([11, 13]);
  });

  it('la case de commission coche puis décoche toute la commission', async () => {
    const restauration = mkCommission(2, 'Restauration');
    const typed = [
      mkTeam(11, 'Bar', restauration),
      mkTeam(13, 'Cuisine', restauration),
      mkTeam(12, 'Accueil', mkCommission(1, 'Accueil')),
    ];
    const { fixture, completeWith } = await makeDialog({ teams: typed, selected: [] });
    const groups = fixture.componentInstance.filteredGroups();
    const resto = groups.find((g) => g.label === 'Restauration')!;
    fixture.componentInstance.toggleGroup(resto.teams);
    expect(fixture.componentInstance.working().size).toBe(2);
    fixture.componentInstance.toggleGroup(resto.teams);
    expect(fixture.componentInstance.working().size).toBe(0);
    fixture.componentInstance.toggleGroup(resto.teams);
    fixture.componentInstance.validate();
    expect(completeWith).toHaveBeenCalledWith([11, 13]);
  });

  it('Annuler renvoie undefined (pas de changement)', async () => {
    const { fixture, completeWith } = await makeDialog({});
    fixture.componentInstance.cancel();
    expect(completeWith).toHaveBeenCalledWith(undefined);
  });
});
