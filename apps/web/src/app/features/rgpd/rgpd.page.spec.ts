import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { RgpdAlertsTab } from './rgpd-alerts.tab';
import { RgpdJournalTab } from './rgpd-journal.tab';
import { RgpdPage } from './rgpd.page';

const EVENT = {
  id: 1,
  createdAt: '2027-07-20T12:00:00.000Z',
  action: 'VIEW',
  category: 'SANTE',
  entityType: 'participant_health',
  entityId: 1284,
  detail: 'Vue détaillée',
  user: { id: 3, email: 'sante@allegria.local' },
};

const ALERT = {
  id: 5,
  rule: 'SENSITIVE_EXPORT',
  severity: 'CRITICAL',
  status: 'OPEN',
  message: 'Export de données santé',
  createdAt: '2027-07-20T12:00:00.000Z',
  user: { id: 2, email: 'coordination@allegria.local' },
};

describe('RgpdJournalTab', () => {
  function setup() {
    TestBed.configureTestingModule({
      imports: [RgpdJournalTab],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    const fixture = TestBed.createComponent(RgpdJournalTab);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/api/rgpd/users').flush([{ id: 2, email: 'coordination@allegria.local', roles: ['Coordination'] }]);
    return { fixture, http, component: fixture.componentInstance };
  }

  it('charge le journal et affiche le total et la conservation', () => {
    const { fixture, http } = setup();
    http
      .expectOne((r) => r.url === '/api/rgpd/events')
      .flush({ items: [EVENT], total: 1, limit: 20, offset: 0, retentionNote: "Journaux conservés jusqu'à 6 mois après l'événement, puis serveur décommissionné" });
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('1 résultat(s)');
    expect(text).toContain("6 mois après l'événement");
    http.verify();
  });

  it("télécharge l'export CSV avec les filtres, sans pagination, via HttpClient (authentifié)", () => {
    const { http, component } = setup();
    http
      .expectOne((r) => r.url === '/api/rgpd/events')
      .flush({ items: [], total: 0, limit: 20, offset: 0, retentionNote: "Journaux conservés jusqu'à 6 mois après l'événement, puis serveur décommissionné" });
    component.category.set('SANTE');
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
    vi.spyOn(URL, 'revokeObjectURL').mockReturnValue();
    component.exportCsv();
    const req = http.expectOne((r) => r.url === '/api/rgpd/events/export');
    expect(req.request.params.get('category')).toBe('SANTE');
    expect(req.request.params.has('limit')).toBe(false);
    expect(req.request.responseType).toBe('blob');
    req.flush(new Blob(['a;b']));
    expect(component.exporting()).toBe(false);
    http.verify();
  });
});

describe('RgpdAlertsTab', () => {
  it('charge les alertes ouvertes et en marque une comme traitée', () => {
    TestBed.configureTestingModule({
      imports: [RgpdAlertsTab],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    const fixture = TestBed.createComponent(RgpdAlertsTab);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    http
      .expectOne((r) => r.url === '/api/rgpd/alerts' && r.params.get('status') === 'OPEN')
      .flush({ items: [ALERT], total: 1, limit: 50, offset: 0 });
    fixture.detectChanges();

    const component = fixture.componentInstance;
    component.mark({ ...ALERT, status: 'OPEN' } as never, 'RESOLVED');
    const update = http.expectOne('/api/rgpd/alerts/5');
    expect(update.request.method).toBe('PATCH');
    expect(update.request.body).toEqual({ status: 'RESOLVED' });
    update.flush({ ...ALERT, status: 'RESOLVED' });
    http
      .expectOne((r) => r.url === '/api/rgpd/alerts')
      .flush({ items: [], total: 0, limit: 50, offset: 0 });
    http.verify();
  });
});

describe('RgpdPage', () => {
  it("affiche le nombre d'alertes ouvertes dans l'onglet", () => {
    TestBed.configureTestingModule({
      imports: [RgpdPage],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    const fixture = TestBed.createComponent(RgpdPage);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/api/rgpd/stats/summary').flush({
      modifications: 12,
      modificationsPrevious: 10,
      sensitiveAccess: 5,
      exports: 1,
      openAlerts: 2,
      sensitiveByCategory: [],
    });
    http.expectOne('/api/rgpd/users').flush([]);
    http
      .expectOne((r) => r.url === '/api/rgpd/events')
      .flush({ items: [], total: 0, limit: 20, offset: 0, retentionNote: "Journaux conservés jusqu'à 6 mois après l'événement, puis serveur décommissionné" });
    http
      .expectOne((r) => r.url === '/api/rgpd/alerts' && r.params.get('status') === 'OPEN')
      .flush({ items: [ALERT], total: 1, limit: 50, offset: 0 });
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Journal');
    expect(text).toContain('Registre');
    expect(text).toContain('2 alerte(s) à examiner');
    expect(text).toContain('export de données santé');
    http.verify();
  });
});
