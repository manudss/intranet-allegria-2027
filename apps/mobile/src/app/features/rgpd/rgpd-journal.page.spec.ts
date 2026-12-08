import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { RgpdJournalPage } from './rgpd-journal.page';

describe('RgpdJournalPage', () => {
  it('affiche les événements et applique le filtre santé', () => {
    TestBed.configureTestingModule({
      imports: [RgpdJournalPage],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    const fixture = TestBed.createComponent(RgpdJournalPage);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne((r) => r.url === '/api/rgpd/events').flush({
      items: [
        {
          id: 1,
          createdAt: '2027-07-20T12:00:00.000Z',
          action: 'VIEW',
          category: 'SANTE',
          entityType: 'participant_health',
          entityId: 4,
          detail: null,
          user: { id: 3, email: 'sante@allegria.local', roles: ['Équipe santé'] },
        },
      ],
      total: 1,
      retentionNote: 'x',
    });
    http.expectOne('/api/rgpd/stats/by-day').flush({ days: [{ day: '2027-07-20', total: 3 }] });
    http.expectOne('/api/rgpd/stats/summary').flush({ modifications: 4, modificationsPrevious: 3, sensitiveAccess: 2, exports: 1, openAlerts: 2 });
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Consultation');
    expect(text).toContain('sante@allegria.local · Équipe santé');
    expect(text).toContain('2 alerte(s)');

    fixture.componentInstance.select('SENSITIVE');
    const req = http.expectOne((r) => r.url === '/api/rgpd/events');
    expect(req.request.params.get('category')).toBe('SANTE');
    req.flush({ items: [], total: 0, retentionNote: 'x' });
    http.verify();
  });

  it("liste les alertes à examiner et en marque une comme traitée", () => {
    TestBed.configureTestingModule({
      imports: [RgpdJournalPage],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    const fixture = TestBed.createComponent(RgpdJournalPage);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne((r) => r.url === '/api/rgpd/events').flush({ items: [], total: 0, retentionNote: 'x' });
    http.expectOne('/api/rgpd/stats/by-day').flush({ days: [] });
    http.expectOne('/api/rgpd/stats/summary').flush({ modifications: 0, modificationsPrevious: 0, sensitiveAccess: 0, exports: 0, openAlerts: 1 });

    fixture.componentInstance.show('alerts');
    http.expectOne((r) => r.url === '/api/rgpd/alerts' && r.params.get('status') === 'OPEN').flush({
      items: [{ id: 9, rule: 'OFF_HOURS', severity: 'WARNING', status: 'OPEN', message: 'Accès hors plage', createdAt: '2027-07-20T22:00:00.000Z', user: { id: 3, email: 'sante@allegria.local' } }],
      total: 1,
    });
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Accès hors plage');

    fixture.componentInstance.markAlert(fixture.componentInstance.alerts()[0], 'RESOLVED');
    const patch = http.expectOne('/api/rgpd/alerts/9');
    expect(patch.request.body).toEqual({ status: 'RESOLVED' });
    patch.flush({});
    http.expectOne((r) => r.url === '/api/rgpd/alerts').flush({ items: [], total: 0 });
    http.expectOne('/api/rgpd/stats/summary').flush({ modifications: 0, modificationsPrevious: 0, sensitiveAccess: 0, exports: 0, openAlerts: 0 });
    http.verify();
  });
});
