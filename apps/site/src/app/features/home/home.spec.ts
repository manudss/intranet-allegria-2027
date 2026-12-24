import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Home } from './home';
import { styleWords } from './sections/word-cloud/word-cloud';
import { HOME_FAQ_IDS, pickHomeFaq } from './sections/final-call/final-call';
import { buildConfetti } from './sections/joy-hero/joy-hero';
import { cloudWords } from '../../core/content/rassemblement.content';

describe('Accueil « Heureux ceux qui choisissent la joie »', () => {
  async function render() {
    await TestBed.configureTestingModule({
      imports: [Home],
      providers: [provideRouter([])],
    }).compileComponents();
    const fixture = TestBed.createComponent(Home);
    await fixture.whenStable();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  afterEach(() => {
    vi.useRealTimers();
    TestBed.resetTestingModule();
  });

  it('annonce le thème du rassemblement dans le titre principal', async () => {
    const { root } = await render();
    const h1 = root.querySelector('h1');
    expect(h1?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'Heureux ceux qui choisissent la joie',
    );
    expect(root.querySelectorAll('h1')).toHaveLength(1);
    expect(root.textContent).toContain('Alegria, ça veut dire');
  });

  it('affiche les sections attendues avec leurs ancres', async () => {
    const { root } = await render();
    for (const id of ['rassemblement', 'programme', 'participer', 'venir', 'faq']) {
      expect(root.querySelector(`#${id}`)).not.toBeNull();
    }
    expect(root.querySelectorAll('.beat')).toHaveLength(4);
    expect(root.querySelectorAll('.page')).toHaveLength(4);
    expect(root.querySelectorAll('.cloud__words li')).toHaveLength(cloudWords.length);
    expect(root.querySelectorAll('.map__routes path')).toHaveLength(9);
    expect(root.querySelectorAll('details')).toHaveLength(HOME_FAQ_IDS.length);
  });

  it('mène chaque profil vers son parcours', async () => {
    const { root } = await render();
    const links = Array.from(root.querySelectorAll<HTMLAnchorElement>('.blob')).map((a) =>
      a.getAttribute('href'),
    );
    expect(links).toContain('/inscription/jeunes');
    expect(links).toContain('/inscription/familles');
    expect(links).toContain('/inscription/benevoles');
  });

  it('lance les confettis puis rétablit le bouton « Je choisis la joie »', async () => {
    const { fixture, root } = await render();
    vi.useFakeTimers();
    const button = root.querySelector('.hero__choose-btn') as HTMLButtonElement;

    button.click();
    vi.advanceTimersByTime(30);
    fixture.detectChanges();
    expect(button.textContent).toContain('Toi aussi, heureux !');
    expect(root.querySelectorAll('.hero__confetti span')).toHaveLength(36);

    vi.advanceTimersByTime(2700);
    fixture.detectChanges();
    expect(button.textContent).toContain('Je choisis la joie');
    expect(root.querySelector('.hero__confetti')).toBeNull();
  });

  it('rejoue l’animation du thème en remontant le titre', async () => {
    const { fixture, root } = await render();
    vi.useFakeTimers();
    const firstTitle = root.querySelector('h1');
    const replay = root.querySelector('.hero__replay') as HTMLButtonElement;

    replay.click();
    fixture.detectChanges();
    expect(root.querySelector('h1')).toBeNull();

    vi.advanceTimersByTime(50);
    fixture.detectChanges();
    const newTitle = root.querySelector('h1');
    expect(newTitle).not.toBeNull();
    expect(newTitle).not.toBe(firstTitle);
  });

  it('donne un nom accessible à la carte et aux illustrations', async () => {
    const { root } = await render();
    expect(root.querySelector('svg.map')?.getAttribute('aria-label')).toContain('Saint-Étienne');
    for (const img of Array.from(root.querySelectorAll('.beat img'))) {
      expect(img.getAttribute('alt')?.length).toBeGreaterThan(10);
    }
  });
});

describe('Mise en forme des sections de l’accueil', () => {
  it('grossit les mots selon leur poids et met en valeur l’espérance', () => {
    const styled = styleWords([
      { word: 'Espérance', weight: 6.4 },
      { word: 'Cap', weight: 2 },
    ]);
    expect(styled[0]).toMatchObject({ size: 5.6, strong: true, color: '#E3314D' });
    expect(styled[1]).toMatchObject({ size: 1.75, strong: false });
  });

  it('reprend les questions de l’accueil depuis la FAQ complète, dans l’ordre', () => {
    expect(pickHomeFaq().map((item) => item.id)).toEqual(HOME_FAQ_IDS);
    expect(pickHomeFaq(['inconnue', 'qui-encadre']).map((item) => item.id)).toEqual([
      'qui-encadre',
    ]);
  });

  it('répartit les confettis tout autour du bouton', () => {
    const confetti = buildConfetti(4);
    expect(confetti.map((c) => c.dx)).toEqual(['120px', '0px', '-194px', '0px']);
    expect(new Set(confetti.map((c) => c.color)).size).toBe(4);
  });
});
