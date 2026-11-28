import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it } from 'vitest';
import { PlaceSelection, PlaceSelectComponent } from './place-select.component';

const options = [
  { id: 1, name: 'Grande salle (exemple)', kind: 'GATHERING', rooms: [{ id: 10, name: 'Salle A', displayName: 'Grande salle (exemple) · Salle A' }] },
  { id: 2, name: 'Parc (exemple)', kind: 'PARK', rooms: [] },
];

describe('PlaceSelectComponent', () => {
  let http: HttpTestingController;

  const setup = async (placeId: number | null) => {
    TestBed.configureTestingModule({ imports: [PlaceSelectComponent], providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(PlaceSelectComponent);
    fixture.componentRef.setInput('placeId', placeId);
    const emitted: PlaceSelection[] = [];
    fixture.componentInstance.selectionChange.subscribe((s) => emitted.push(s));
    fixture.detectChanges();
    http.expectOne('/api/place-options').flush(options);
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, emitted, el: fixture.nativeElement as HTMLElement };
  };

  afterEach(() => { http.match((r) => r.url.startsWith('/api/places/')).forEach((r) => r.error(new ProgressEvent('x'), { status: 403 })); http.verify(); });

  it("ne propose aucune salle tant qu'aucun lieu n'est choisi", async () => {
    const { el } = await setup(null);
    expect(el.querySelector('[data-testid="place-select-room"]')).toBeNull();
  });

  it("propose les salles du seul lieu choisi, et pas de salle pour un lieu sans salle", async () => {
    const withRooms = await setup(1);
    expect(withRooms.el.querySelector('[data-testid="place-select-room"]')).not.toBeNull();
    TestBed.resetTestingModule();
    const without = await setup(2);
    expect(without.el.querySelector('[data-testid="place-select-room"]')).toBeNull();
  });

  it("affiche la carte du lieu choisi avec accès à sa fiche (refus de droit : nom seul, sans lien)", async () => {
    const { fixture, el } = await setup(1);
    http.expectOne('/api/places/1').flush({ id: 1, name: 'Grande salle (exemple)', kind: 'GATHERING', address: '12 rue de l\'Exemple', postalCode: '42000', city: 'Saint-Étienne', latitude: null, longitude: null, rooms: [] });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelector('a[href="/lieux/1"]')).not.toBeNull();
    expect(el.textContent).toContain('12 rue de l');
  });

  it("changer de lieu remet la salle à vide", async () => {
    const { fixture, emitted } = await setup(1);
    (fixture.componentInstance as unknown as { pickPlace(id: number | null): void }).pickPlace(2);
    expect(emitted).toEqual([{ placeId: 2, roomId: null }]);
  });

  it("« Sans salle » donne un lieu seul (roomId nul)", async () => {
    const { fixture, emitted } = await setup(1);
    (fixture.componentInstance as unknown as { pickRoom(id: number | null): void }).pickRoom(0);
    expect(emitted).toEqual([{ placeId: 1, roomId: null }]);
  });
});
