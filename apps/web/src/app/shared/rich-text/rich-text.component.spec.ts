import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { RichTextComponent } from './rich-text.component';

describe('RichTextComponent', () => {
  it('rend le texte formaté dans le DOM', async () => {
    await TestBed.configureTestingModule({ imports: [RichTextComponent] }).compileComponents();
    const fixture = TestBed.createComponent(RichTextComponent);
    fixture.componentRef.setInput('text', '**Bonjour**\n- un\n- deux');
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('strong')?.textContent).toBe('Bonjour');
    expect(el.querySelectorAll('li').length).toBe(2);
    expect(el.innerHTML).not.toContain('<script');
  });

  it('applique la classe de limitation quand clamp est actif', async () => {
    await TestBed.configureTestingModule({ imports: [RichTextComponent] }).compileComponents();
    const fixture = TestBed.createComponent(RichTextComponent);
    fixture.componentRef.setInput('text', 'texte long');
    fixture.componentRef.setInput('clamp', true);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.rt-clamp')).not.toBeNull();
  });
});
