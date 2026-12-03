import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { MarkdownEditorComponent } from './markdown-editor.component';

describe('MarkdownEditorComponent', () => {
  async function make() {
    await TestBed.configureTestingModule({ imports: [MarkdownEditorComponent] }).compileComponents();
    const fixture = TestBed.createComponent(MarkdownEditorComponent);
    fixture.componentRef.setInput('value', 'Bonjour le monde');
    fixture.detectChanges();
    return fixture;
  }

  it('entoure la sélection avec le marqueur de gras', async () => {
    const fixture = await make();
    const area: HTMLTextAreaElement = fixture.nativeElement.querySelector('textarea');
    area.setSelectionRange(8, 15); // sélectionne « le mond » dans « Bonjour le monde »
    const boldBtn: HTMLButtonElement = fixture.nativeElement.querySelector('button[aria-label="Gras"]');
    boldBtn.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.value()).toBe('Bonjour **le mond**e');
  });

  it('bascule en aperçu et affiche le rendu', async () => {
    const fixture = await make();
    fixture.componentRef.setInput('value', '**Gras**');
    fixture.detectChanges();
    const toggle: HTMLButtonElement = fixture.nativeElement.querySelector('[data-testid="md-preview-toggle"]');
    toggle.click();
    fixture.detectChanges();
    const preview: HTMLElement = fixture.nativeElement.querySelector('[data-testid="md-preview"]');
    expect(preview).not.toBeNull();
    expect(preview.querySelector('strong')?.textContent).toBe('Gras');
    expect(fixture.nativeElement.querySelector('textarea')).toBeNull();
  });
});
