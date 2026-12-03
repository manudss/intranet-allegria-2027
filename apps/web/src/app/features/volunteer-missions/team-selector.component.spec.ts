import { TestBed } from '@angular/core/testing';
import { TuiDialogService } from '@taiga-ui/core';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { VolunteerTeam } from '../../models/models';
import { MissionTeamSelectorComponent } from './team-selector.component';

const mkTeam = (id: number, name: string): VolunteerTeam => ({
  id,
  name,
  code: name.toUpperCase(),
  description: null,
  isActive: true,
  createdAt: '2027-07-01T00:00:00.000Z',
  updatedAt: '2027-07-01T00:00:00.000Z',
});

const teams = [
  mkTeam(2, 'Bar'),
  mkTeam(1, 'Accueil'),
  mkTeam(3, 'Cuisine'),
  mkTeam(4, 'Déco'),
  mkTeam(5, 'Esthétique'),
];

async function makeComponent(opts: {
  myTeamIds?: number[];
  selectedTeamIds?: readonly number[] | null;
  dialogResult?: readonly number[] | null | undefined;
}) {
  const open = vi.fn(() => of(opts.dialogResult));
  await TestBed.configureTestingModule({
    imports: [MissionTeamSelectorComponent],
    providers: [{ provide: TuiDialogService, useValue: { open } }],
  }).compileComponents();
  const fixture = TestBed.createComponent(MissionTeamSelectorComponent);
  fixture.componentRef.setInput('teams', teams);
  fixture.componentRef.setInput('myTeamIds', opts.myTeamIds ?? []);
  fixture.componentRef.setInput('selectedTeamIds', opts.selectedTeamIds ?? null);
  fixture.detectChanges();
  return { fixture, open };
}

describe('MissionTeamSelectorComponent', () => {
  it('résumé « Toutes les équipes » quand la sélection est null', async () => {
    const { fixture } = await makeComponent({});
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Toutes les équipes (5)');
  });

  it('résumé « Aucune équipe » quand tout est décoché', async () => {
    const { fixture } = await makeComponent({ selectedTeamIds: [] });
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Aucune équipe');
  });

  it('au-delà de 3 équipes : 3 chips puis compteur « +N autres » (une seule ligne)', async () => {
    const { fixture } = await makeComponent({ selectedTeamIds: [1, 2, 3, 4, 5] });
    const component = fixture.componentInstance;
    expect(component.summaryTeams().map((team) => team.id)).toEqual([1, 2, 3]);
    expect(component.extraCount()).toBe(2);
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('+2 autres');
  });

  it('la croix d\'une chip retire l\'équipe de la sélection', async () => {
    const { fixture } = await makeComponent({ selectedTeamIds: [1, 2, 3] });
    const spy = vi.fn();
    fixture.componentInstance.selectionChange.subscribe(spy);
    fixture.componentInstance.remove(2);
    expect(spy).toHaveBeenCalledWith([1, 3]);
  });

  it('la croix depuis « Toutes » retire l\'équipe de la liste complète', async () => {
    const { fixture } = await makeComponent({ selectedTeamIds: null });
    const spy = vi.fn();
    fixture.componentInstance.selectionChange.subscribe(spy);
    fixture.componentInstance.remove(2);
    expect(spy).toHaveBeenCalledWith([1, 3, 4, 5]);
  });

  it('« Tout effacer » décoche tout (sélection vide persistable)', async () => {
    const { fixture } = await makeComponent({ selectedTeamIds: [1, 2] });
    const spy = vi.fn();
    fixture.componentInstance.selectionChange.subscribe(spy);
    fixture.componentInstance.clearAll();
    expect(spy).toHaveBeenCalledWith([]);
  });

  it('« Mes équipes » émet exactement les équipes de la personne et s\'allume', async () => {
    const { fixture } = await makeComponent({ myTeamIds: [3, 1], selectedTeamIds: [3, 1] });
    const component = fixture.componentInstance;
    expect(component.isMineSelected()).toBe(true);
    const spy = vi.fn();
    component.selectionChange.subscribe(spy);
    component.selectMine();
    expect(spy).toHaveBeenCalledWith([1, 3]);
  });

  it('la pop-up renvoie la nouvelle sélection', async () => {
    const { fixture, open } = await makeComponent({ dialogResult: [2, 4] });
    const spy = vi.fn();
    fixture.componentInstance.selectionChange.subscribe(spy);
    fixture.componentInstance.openDialog();
    expect(open).toHaveBeenCalled();
    expect(spy).toHaveBeenCalledWith([2, 4]);
  });

  it('l\'annulation de la pop-up ne change rien', async () => {
    const { fixture } = await makeComponent({ dialogResult: undefined });
    const spy = vi.fn();
    fixture.componentInstance.selectionChange.subscribe(spy);
    fixture.componentInstance.openDialog();
    expect(spy).not.toHaveBeenCalled();
  });
});
