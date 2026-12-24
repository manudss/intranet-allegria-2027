import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RevealOnScroll } from './reveal-on-scroll';

@Component({
  imports: [RevealOnScroll],
  template: `<section appReveal>contenu</section>`,
})
class Host {}

type ObserverCallback = (entries: Partial<IntersectionObserverEntry>[]) => void;

describe('RevealOnScroll', () => {
  let callback: ObserverCallback | undefined;
  const observe = vi.fn();
  const disconnect = vi.fn();

  function stubReducedMotion(reduce: boolean): void {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: reduce }) as MediaQueryList),
    );
  }

  beforeEach(() => {
    callback = undefined;
    observe.mockClear();
    disconnect.mockClear();
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(cb: ObserverCallback) {
          callback = cb;
        }
        observe = observe;
        disconnect = disconnect;
      },
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    TestBed.resetTestingModule();
  });

  async function render() {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    return { fixture, section: fixture.nativeElement.querySelector('section') as HTMLElement };
  }

  it('attend que le bloc entre dans l’écran avant de jouer ses animations', async () => {
    stubReducedMotion(false);
    const { fixture, section } = await render();

    expect(observe).toHaveBeenCalledWith(section);
    expect(section.classList.contains('reveal-pending')).toBe(true);
    expect(section.classList.contains('is-visible')).toBe(false);

    callback?.([{ isIntersecting: false }]);
    await fixture.whenStable();
    expect(section.classList.contains('is-visible')).toBe(false);

    callback?.([{ isIntersecting: true }]);
    await fixture.whenStable();
    expect(section.classList.contains('is-visible')).toBe(true);
    expect(disconnect).toHaveBeenCalled();
  });

  it('révèle tout de suite le bloc si l’utilisateur préfère réduire les animations', async () => {
    stubReducedMotion(true);
    const { section } = await render();

    expect(observe).not.toHaveBeenCalled();
    expect(section.classList.contains('reveal-pending')).toBe(false);
    expect(section.classList.contains('is-visible')).toBe(true);
  });

  it('révèle tout de suite le bloc si le navigateur ne connaît pas IntersectionObserver', async () => {
    stubReducedMotion(false);
    vi.stubGlobal('IntersectionObserver', undefined);
    const { section } = await render();

    expect(section.classList.contains('is-visible')).toBe(true);
  });

  it('arrête l’observation quand le bloc est détruit', async () => {
    stubReducedMotion(false);
    const { fixture } = await render();
    fixture.destroy();
    expect(disconnect).toHaveBeenCalled();
  });
});
