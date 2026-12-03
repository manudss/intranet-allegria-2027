import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { describe, expect, it } from 'vitest';
import { StaffFamilyDocuments } from './staff-documents';
import { previewKind } from './document-viewer';

const pieces = [
  { id: 'p1', name: 'Carte.png', mime: 'image/png', status: 'ACCEPTED', reason: '', createdAt: '2026-11-20T12:00:00Z' },
  { id: 'p2', name: 'Attestation.pdf', mime: 'application/pdf', status: 'RECEIVED', reason: '', createdAt: '2026-11-21T12:00:00Z' },
];

describe('pièces d’un dossier', () => {
  it('choisit le type d’aperçu selon le fichier', () => {
    expect(previewKind('application/pdf')).toBe('pdf');
    expect(previewKind('image/jpeg')).toBe('image');
    expect(previewKind('text/html')).toBe('none');
  });

  it('ouvre d’office la pièce à vérifier, affiche son statut et demande son aperçu', async () => {
    TestBed.configureTestingModule({ imports: [StaffFamilyDocuments], providers: [provideHttpClient(), provideHttpClientTesting()] });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(StaffFamilyDocuments);
    fixture.componentRef.setInput('family', 'f1');
    fixture.componentRef.setInput('youth', 'y1');
    fixture.detectChanges();
    http.expectOne('/api/family-registrations/f1/youths/y1/documents').flush(pieces);
    await fixture.whenStable();
    fixture.detectChanges();
    const text = fixture.nativeElement.textContent;
    expect(text).toContain('À vérifier');
    expect(text).toContain('Acceptée');
    expect(fixture.nativeElement.querySelector('app-document-viewer')).toBeTruthy();
    await fixture.whenStable();
    http.expectOne('/api/family-registrations/f1/youths/y1/documents/p2').flush(new Blob([]), { status: 500, statusText: 'x' });
    fixture.detectChanges();
  });

  it('refuse de demander une correction sans motif', async () => {
    TestBed.configureTestingModule({ imports: [StaffFamilyDocuments], providers: [provideHttpClient(), provideHttpClientTesting()] });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(StaffFamilyDocuments);
    fixture.componentRef.setInput('family', 'f1');
    fixture.componentRef.setInput('youth', 'y1');
    fixture.detectChanges();
    http.expectOne('/api/family-registrations/f1/youths/y1/documents').flush(pieces);
    await fixture.whenStable();
    fixture.detectChanges();
    const btn = [...fixture.nativeElement.querySelectorAll('button')].find((b: HTMLElement) => b.textContent?.includes('Demander une nouvelle pièce')) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
  });
});
