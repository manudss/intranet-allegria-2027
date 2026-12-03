import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { FilterChipComponent } from './filter-chip.component';
import { autoColor } from '../auto-color';

describe('FilterChipComponent', () => {
  it('expose l\'état sélectionné avec coche et couleur dérivée de la valeur', async () => {
    await TestBed.configureTestingModule({ imports: [FilterChipComponent] }).compileComponents();
    const fixture = TestBed.createComponent(FilterChipComponent);
    fixture.componentRef.setInput('selected', true);
    fixture.componentRef.setInput('colorKey', 'En cours');
    fixture.detectChanges();

    const button: HTMLElement = fixture.nativeElement.querySelector('button.filter-chip');
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.classList.contains('off')).toBe(false);
    expect(button.style.getPropertyValue('--chip-color')).toBe(autoColor('En cours').base);
  });

  it('l\'état désélectionné est neutre (pas de couleur)', async () => {
    await TestBed.configureTestingModule({ imports: [FilterChipComponent] }).compileComponents();
    const fixture = TestBed.createComponent(FilterChipComponent);
    fixture.componentRef.setInput('selected', false);
    fixture.componentRef.setInput('colorKey', 'En cours');
    fixture.detectChanges();

    const button: HTMLElement = fixture.nativeElement.querySelector('button.filter-chip');
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.classList.contains('off')).toBe(true);
  });

  it('une couleur explicite prime sur la couleur dérivée', async () => {
    await TestBed.configureTestingModule({ imports: [FilterChipComponent] }).compileComponents();
    const fixture = TestBed.createComponent(FilterChipComponent);
    fixture.componentRef.setInput('color', 'hsl(200, 70%, 46%)');
    fixture.componentRef.setInput('colorKey', 'Autre');
    fixture.detectChanges();

    const button: HTMLElement = fixture.nativeElement.querySelector('button.filter-chip');
    expect(button.style.getPropertyValue('--chip-color')).toBe('hsl(200, 70%, 46%)');
  });
});
