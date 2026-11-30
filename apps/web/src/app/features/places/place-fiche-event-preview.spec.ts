import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute } from '@angular/router';
import { Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { MyAccessService } from '../../core/my-access.service';
import { GatheringGroupsApiService } from '../gathering-groups/gathering-groups.api';
import { ProgramApiService, VolunteerMissionsApiService } from '../../services/api.services';
import { PlacesApiService } from './places.api';
import { PlaceFichePageComponent } from './place-fiche-page';

type Preview = { dryRun: true; move: boolean; from: string; to: string };

function setup() {
  const previews = new Map<number, Subject<Preview>>();
  const programApi = {
    previewSequencePlace: vi.fn((id: number) => {
      const s = new Subject<Preview>();
      previews.set(id, s);
      return s;
    }),
  };
  TestBed.configureTestingModule({
    providers: [
      provideZonelessChangeDetection(),
      { provide: ProgramApiService, useValue: programApi },
      { provide: PlacesApiService, useValue: { fiche: vi.fn(() => new Subject()) } },
      { provide: MyAccessService, useValue: { load: vi.fn(), can: () => true } },
      { provide: VolunteerMissionsApiService, useValue: {} },
      { provide: GatheringGroupsApiService, useValue: {} },
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => '5' }, queryParamMap: { get: () => null } } } },
    ],
  });
  const c = TestBed.runInInjectionContext(() => new PlaceFichePageComponent());
  c.fiche.set({ id: 5, name: 'Gymnase' } as never);
  return { c, previews };
}

describe('Fiche lieu : simulation du rattachement d\'un événement', () => {
  it("la réponse de l'ancien choix n'écrase jamais la conséquence ni le refus du choix courant (réponses inversées)", () => {
    const { c, previews } = setup();
    c.pickEvent(1);
    c.pickEvent(2);
    // L'ancienne requête répond APRÈS (refus) : ignorée.
    previews.get(1)!.error({ error: { message: 'Refus ancien choix' } });
    expect(c.eventRefused()).toBe(false);
    expect(c.eventConsequence()).toBe('');
    previews.get(2)!.next({ dryRun: true, move: true, from: 'A', to: 'Gymnase' });
    expect(c.eventConsequence()).toContain('quitte la ligne « A »');
    // Un succès tardif de l'ancien choix ne change rien non plus.
    previews.get(1)!.next({ dryRun: true, move: false, from: 'X', to: 'Y' });
    expect(c.eventConsequence()).toContain('quitte la ligne « A »');
  });

  it('un refus du choix courant bloque la confirmation et reste affiché', () => {
    const { c, previews } = setup();
    c.pickEvent(3);
    previews.get(3)!.error({ error: { message: 'Une séquence figée ne peut pas changer de ligne' } });
    expect(c.eventRefused()).toBe(true);
    expect(c.eventConsequence()).toContain('figée');
    c.pickEvent(null);
    expect(c.eventRefused()).toBe(false);
    expect(c.eventConsequence()).toBe('');
  });
});
