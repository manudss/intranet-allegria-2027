import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import type { VolunteerOrganizationEntry } from '../../models/models';
import { searchKey, organizationTree } from './organization-tree';
import { VolunteerOrganizationComponent } from './volunteer-organization';

function entry(
  id: number,
  parentTeamId: number | null,
  organizationKind: VolunteerOrganizationEntry['organizationKind'],
  name: string,
  more?: Partial<VolunteerOrganizationEntry>,
): VolunteerOrganizationEntry {
  return {
    id,
    parentTeamId,
    organizationKind,
    name,
    description: null,
    usefulInfo: null,
    preparation: null,
    dayOfPeople: null,
    dayOfUnassignedCount: null,
    lists: [],
    ...more,
  };
}
const entries = [
  entry(1, null, 'COPIL', 'COPIL'),
  entry(2, 1, 'COMMISSION', 'Logistique', {
    lists: [
      { kind: 'responsables', state: 'inactive' },
      { kind: 'commissions', state: 'inactive' },
      { kind: 'benevoles', state: 'inactive' },
    ],
  }),
  entry(3, 2, 'SUB_COMMISSION', 'Équipe de transport', {
    description: 'Organise les déplacements.',
    preparation: [{ name: 'Référent fictif', alsoInParent: true }],
    dayOfPeople: ['Fiche fictive, sans équipe'],
    lists: [
      { kind: 'responsables', state: 'inactive' },
      { kind: 'benevoles', state: 'inactive' },
    ],
    dayOfUnassignedCount: 2,
  }),
  entry(4, 3, 'TEAM', 'Accueil des cars', { dayOfPeople: ['Volontaire fictif'] }),
  entry(5, 99, 'SUB_COMMISSION', 'Hors périmètre'),
  entry(6, 2, 'TEAM', 'Accueil direct', { dayOfPeople: ['Volontaire direct fictif'] }),
  entry(7, 1, 'TEAM', 'Équipe mal rattachée'),
];

describe('Annuaire des commissions', () => {
  it('garde la hiérarchie autorisée et ignore les branches dont le parent n’est pas visible', () => {
    const tree = organizationTree(entries);
    expect(tree.root?.name).toBe('COPIL');
    expect(tree.children.get(3)?.map((x) => x.name)).toEqual(['Accueil des cars']);
    expect(tree.children.get(2)?.map((x) => x.name)).toEqual([
      'Équipe de transport',
      'Accueil direct',
    ]);
    expect(tree.valid.has(5)).toBe(false);
    expect(tree.valid.has(7)).toBe(false);
    expect(searchKey('  ÉQUIPE  ')).toBe('equipe');
  });

  it('sépare préparation et Jour J et ne crée pas de mailto pour une liste non activée', async () => {
    await TestBed.configureTestingModule({
      imports: [VolunteerOrganizationComponent],
    }).compileComponents();
    const fixture = TestBed.createComponent(VolunteerOrganizationComponent);
    fixture.componentRef.setInput('entries', entries);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const pick = (name: string) => {
      const button = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
        (b) => b.textContent?.trim() === name,
      );
      expect(button).toBeDefined();
      button?.click();
      fixture.detectChanges();
    };
    expect(host.querySelector('h2')?.textContent?.trim()).toBe('COPIL');
    pick('Logistique');
    expect(host.querySelector('#organigramme-sous-commissions')?.textContent?.trim()).toBe(
      'Sous-commissions · Logistique',
    );
    expect(host.querySelector('[aria-label="Jour J"]')?.textContent).toContain('Volontaire fictif');
    expect(host.querySelector('[aria-label="Jour J"]')?.textContent).toContain(
      'Volontaire direct fictif',
    );
    expect(host.querySelector('[aria-label="Jour J"]')?.textContent).toContain(
      'Fiche fictive, sans équipe',
    );
    const listTitles = () =>
      [...host.querySelectorAll('.org-list-contact h4')].map((el) => el.textContent?.trim());
    expect(listTitles()).toEqual([
      'Responsables de la commission',
      'Commissions et sous-commissions',
      'Tous les bénévoles de la commission',
    ]);
    expect(host.querySelector('a[href^="mailto:"]')).toBeNull();
    expect(host.querySelector('.org-subpanel')?.textContent).not.toContain('Accueil direct');
    pick('Accueil direct');
    expect(host.querySelector('h2')?.textContent?.trim()).toBe('Accueil direct');
    expect(host.querySelector('[aria-label="Jour J"]')?.textContent).toContain(
      'Rattachée à Logistique',
    );
    pick('Équipe de transport');
    expect(listTitles()).toEqual([
      'Responsables de la sous-commission',
      'Tous les bénévoles de la sous-commission',
    ]);
    const detail = host.querySelector('.org-detail');
    expect(detail?.textContent).toContain('Organise les déplacements.');
    expect(detail?.querySelector('[aria-label="Préparation"]')?.textContent).toContain(
      'Référent fictif',
    );
    expect(detail?.querySelector('[aria-label="Préparation"]')?.textContent).toContain(
      'Également membre de Logistique',
    );
    expect(detail?.querySelector('[aria-label="Jour J"]')?.textContent).toContain(
      'Accueil des cars',
    );
    expect(detail?.querySelector('[aria-label="Jour J"]')?.textContent).toContain('2 bénévoles');
    expect(detail?.querySelector('a[href^="mailto:"]')).toBeNull();
    expect(host.textContent).not.toContain('Hors périmètre');
  });
});
