import { TestBed } from '@angular/core/testing';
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

const teams = [mkTeam(2, 'Bar'), mkTeam(1, 'Accueil'), mkTeam(3, 'Cuisine')];

async function makeComponent(opts: {
  myTeamIds?: number[];
  selectedTeamIds?: readonly number[] | null;
}) {
  await TestBed.configureTestingModule({
    imports: [MissionTeamSelectorComponent],
  }).compileComponents();
  const fixture = TestBed.createComponent(MissionTeamSelectorComponent);
  fixture.componentRef.setInput('teams', teams);
  fixture.componentRef.setInput('myTeamIds', opts.myTeamIds ?? []);
  fixture.componentRef.setInput('selectedTeamIds', opts.selectedTeamIds ?? null);
  fixture.detectChanges();
  return fixture;
}

describe('MissionTeamSelectorComponent', () => {
  it('trie les équipes par nom et marque toutes sélectionnées par défaut', async () => {
    const fixture = await makeComponent({});
    const component = fixture.componentInstance;
    expect(component.sortedTeams().map((team) => team.id)).toEqual([1, 2, 3]);
    expect(component.isSelected(2)).toBe(true);
  });

  it('désélectionner une équipe émet la liste restante', async () => {
    const fixture = await makeComponent({});
    const spy = vi.fn();
    fixture.componentInstance.selectionChange.subscribe(spy);
    fixture.componentInstance.toggle(2);
    expect(spy).toHaveBeenCalledWith([1, 3]);
  });

  it('resélectionner toutes les équipes émet null (toutes)', async () => {
    const fixture = await makeComponent({ selectedTeamIds: [1, 3] });
    const spy = vi.fn();
    fixture.componentInstance.selectionChange.subscribe(spy);
    fixture.componentInstance.toggle(2);
    expect(spy).toHaveBeenCalledWith(null);
  });

  it('« Mes équipes » émet exactement les équipes de la personne', async () => {
    const fixture = await makeComponent({ myTeamIds: [3, 1] });
    const component = fixture.componentInstance;
    expect(component.myTeams().map((team) => team.id)).toEqual([1, 3]);
    const spy = vi.fn();
    component.selectionChange.subscribe(spy);
    component.selectMine();
    expect(spy).toHaveBeenCalledWith([1, 3]);
  });

  it('reconnaît l\'état « Mes équipes » actif', async () => {
    const fixture = await makeComponent({ myTeamIds: [1, 3], selectedTeamIds: [3, 1] });
    expect(fixture.componentInstance.isMineSelected()).toBe(true);
  });
});
