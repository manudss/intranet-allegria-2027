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
          user: { id: 3, email: 'sante@allegria.local' },
        },
      ],
      total: 1,
      retentionNote: 'x',
    });
    http.expectOne('/api/rgpd/stats/by-day').flush({ days: [{ day: '2027-07-20', total: 3 }] });
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Consultation');

    fixture.componentInstance.select('SENSITIVE');
    const req = http.expectOne((r) => r.url === '/api/rgpd/events');
    expect(req.request.params.get('category')).toBe('SANTE');
    req.flush({ items: [], total: 0, retentionNote: 'x' });
    http.verify();
  });
});
