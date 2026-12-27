import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../core/auth.service';
import { VolunteerTeam } from '../../models/models';
import { VolunteerTeamsApiService } from '../../services/api.services';
import { VolunteerTeamsPage } from './volunteer-teams';

const team: VolunteerTeam = {
  id: 1,
  name: 'Liturgie',
  code: 'LITURGIE',
  description: 'Service liturgique',
  isActive: true,
  createdAt: '2027-07-01T00:00:00.000Z',
  updatedAt: '2027-07-02T00:00:00.000Z',
};

describe('VolunteerTeamsPage', () => {
  it('charge les équipes, leur commission, et ouvre le formulaire de création', async () => {
    const api = {
      list: vi.fn(() => of([team])),
      organization: vi.fn(() =>
        of([
          {
            id: 1,
            name: 'Liturgie',
            code: 'LITURGIE',
            organizationKind: 'TEAM',
            parentTeamId: 12,
            isActive: true,
            commission: {
              id: 12,
              code: 'ORG_LOG_TRANSPORT',
              name: 'Transport',
              kind: 'SUB_COMMISSION',
            },
          },
          {
            id: 2,
            name: 'Équipe historique',
            code: 'HISTORIQUE',
            organizationKind: null,
            parentTeamId: null,
            isActive: true,
            commission: null,
          },
        ]),
      ),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [VolunteerTeamsPage],
      providers: [
        { provide: VolunteerTeamsApiService, useValue: api },
        { provide: AuthService, useValue: { hasAnyRole: () => true } },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(VolunteerTeamsPage);
    fixture.componentInstance.ngOnInit();
    await fixture.whenStable();

    expect(fixture.componentInstance.items()).toEqual([team]);
    // La commission remplace le type d'équipe dans les écrans.
    expect(fixture.componentInstance.commissionLabel(1)).toBe('Transport');
    expect(fixture.componentInstance.commissionLabel(2)).toBe('Hors organigramme');
    expect(fixture.componentInstance.commissionLabel(null)).toBe('—');

    fixture.componentInstance.create();
    expect(fixture.componentInstance.opened()).toBe(true);
    expect(fixture.componentInstance.mode()).toBe('create');
    expect(fixture.componentInstance.model().typeId).toBeNull();
  });
});
