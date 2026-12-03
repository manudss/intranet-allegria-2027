import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { MarkdownEditorComponent } from './markdown-editor.component';

describe('MarkdownEditorComponent (WYSIWYG)', () => {
  async function make(value: string) {
    await TestBed.configureTestingModule({ imports: [MarkdownEditorComponent] }).compileComponents();
    const fixture = TestBed.createComponent(MarkdownEditorComponent);
    fixture.componentRef.setInput('value', value);
    fixture.componentRef.setInput('label', 'Description');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }
  const area = (f: { nativeElement: HTMLElement }) =>
    f.nativeElement.querySelector('[data-testid="md-editable"]') as HTMLElement;

  it('affiche le Markdown déjà mis en forme, sans bouton Aperçu', async () => {
    const f = await make('**Gras** et *italique*\n\n- un\n- deux');
    const el = area(f);
    expect(el.querySelector('strong')?.textContent).toBe('Gras');
    expect(el.querySelector('em')?.textContent).toBe('italique');
    expect(el.querySelectorAll('li').length).toBe(2);
    expect(f.nativeElement.textContent).not.toContain('Aperçu');
    expect(el.textContent).not.toContain('**');
  });

  it('expose un libellé visible et un champ textbox accessible', async () => {
    const f = await make('');
    expect(f.nativeElement.querySelector('.md-label').textContent).toContain('Description');
    expect(area(f).getAttribute('role')).toBe('textbox');
    expect(area(f).getAttribute('aria-multiline')).toBe('true');
  });

  it('renvoie du Markdown quand on modifie le rendu', async () => {
    const f = await make('Bonjour');
    const el = area(f);
    el.innerHTML = '<p>Salut <b>toi</b></p><ul><li>a</li><li>b</li></ul>';
    el.dispatchEvent(new Event('input'));
    expect(f.componentInstance.value()).toBe('Salut **toi**\n\n- a\n- b');
  });

  it('met à jour le rendu quand la valeur change de l\u2019extérieur', async () => {
    const f = await make('un');
    f.componentRef.setInput('value', '### Titre');
    f.detectChanges();
    await f.whenStable();
    expect(area(f).querySelector('h5')?.textContent).toBe('Titre');
  });

  it('applique une hauteur minimale selon rows', async () => {
    const f = await make('');
    f.componentRef.setInput('rows', 6);
    f.detectChanges();
    expect(area(f).style.minBlockSize).toBe('12em');
  });
});
