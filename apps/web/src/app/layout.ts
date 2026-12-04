import { Component, ElementRef, TemplateRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Title } from '@angular/platform-browser';
import {
  ActivatedRouteSnapshot,
  NavigationCancel,
  NavigationEnd,
  NavigationError,
  NavigationStart,
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from '@angular/router';
import { TuiButton, TuiDialogService, TuiIcon } from '@taiga-ui/core';
import { GLOSSARY, tourFor } from './shared/help-content';
import {
  MenuEntry,
  NAV_GROUPS,
  PageEntry,
  filterMenu,
  MENU_MODULES,
  filterPages,
  routeRolesByPath,
  searchablePages,
} from './layout-menu';
import { filter, finalize, map, startWith } from 'rxjs';
import { AuthService } from './core/auth.service';
import { MyAccessService } from './core/my-access.service';
import { AppearanceToggle } from '@mej-allegria/appearance';
import { LoadingSkeletonComponent } from './shared/loading-skeleton.component';
import { PAGE_HELP } from './shared/page-help';
import { TuiNavigation } from '@taiga-ui/layout';
import { NgTemplateOutlet } from "@angular/common";
import { TuiAvatar, TuiChevron, TuiFade } from "@taiga-ui/kit";

@Component({
  selector: 'app-layout',
  standalone: true,
  imports: [
    AppearanceToggle,
    NgTemplateOutlet,
    RouterLink,
    RouterLinkActive,
    RouterOutlet,
    TuiButton,
    TuiIcon,
    TuiNavigation,
    TuiChevron,
    TuiFade,
    TuiAvatar,
    LoadingSkeletonComponent,
  ],
  templateUrl: './layout.html',
  styleUrl: './layout.scss',
  host: {
    '(document:keydown.control.k)': 'onGotoShortcut($event)',
    '(document:keydown.meta.k)': 'onGotoShortcut($event)',
  },
})
export class Layout {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly myAccess = inject(MyAccessService);
  private readonly titleService = inject(Title);

  protected readonly currentPageTitle = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      startWith(null),
      map(() => this.getRouteTitle()),
    ),
    { initialValue: 'Accueil' },
  );

  /** Vrai entre le début d'une navigation et l'affichage de la page : on montre alors un squelette. */
  protected readonly navigating = toSignal(
    this.router.events.pipe(
      filter(
        (event) =>
          event instanceof NavigationStart ||
          event instanceof NavigationEnd ||
          event instanceof NavigationCancel ||
          event instanceof NavigationError,
      ),
      map((event) => event instanceof NavigationStart),
    ),
    { initialValue: false },
  );

  /** Phrase « À quoi sert cette page » pour les pages qui n'ont pas leur propre en-tête. */
  protected readonly shellPurpose = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      startWith(null),
      map(() => {
        const help = PAGE_HELP[this.getRoutePath()];
        return help?.shell ? help.purpose : '';
      }),
    ),
    { initialValue: '' },
  );

  protected readonly expanded = signal(true);
  protected readonly isMobileMenuOpen = signal(false);

  private readonly dialogs = inject(TuiDialogService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly helpTemplate = viewChild.required<TemplateRef<unknown>>('helpDialog');
  protected readonly glossary = GLOSSARY;
  protected readonly helpStep = signal(0);
  protected get helpTour() {
    return tourFor(this.auth.currentUser()?.roles ?? []);
  }

  /** Ouvre l'aide : visite guidée de 3 étapes (relançable) et glossaire. */
  protected openHelp(): void {
    this.helpStep.set(0);
    // La boîte est rendue hors de la coque de l'application : on rend la coque inerte
    // tant qu'elle est ouverte (ni focus, ni lecture du fond). La boîte elle-même ne l'est pas.
    const shell = this.host.nativeElement.querySelector<HTMLElement>('.allegria-shell');
    shell?.setAttribute('inert', '');
    this.dialogs
      .open(this.helpTemplate(), { label: 'Aide', size: 'm' })
      .pipe(finalize(() => shell?.removeAttribute('inert')))
      .subscribe();
  }

  protected readonly navGroups = NAV_GROUPS;

  /** Rôles requis par chemin, lus dans la config des routes : même règle que roleGuard. */
  private readonly rolesByPath = routeRolesByPath(this.router.config);

  /** Menu filtré par rôles : groupe sans page autorisée masqué, groupe réduit à une page en lien direct. */
  protected readonly menuEntries = computed<MenuEntry[]>(() =>
    filterMenu(
      NAV_GROUPS,
      this.rolesByPath,
      (roles) => this.auth.hasAnyRole(roles),
      (path) => {
        // Droits pas encore chargés ou page sans module évident : on garde le lien (le serveur tranche).
        const module = MENU_MODULES[path];
        return !module || !this.myAccess.loaded() ? null : this.myAccess.can(module, 'VIEW');
      },
    ),
  );

  /** Recherche « Aller à… » sur les pages autorisées, y compris hors menu (Glossaire…). */
  protected readonly gotoQuery = signal('');
  protected readonly gotoIndex = signal(0);
  protected readonly gotoResults = computed<PageEntry[]>(() =>
    filterPages(searchablePages(this.router.config), this.gotoQuery(), (roles) =>
      this.auth.hasAnyRole(roles),
    ),
  );

  private readonly gotoTemplate = viewChild<TemplateRef<unknown>>('gotoDialog');

  /** Ctrl+K / Cmd+K ouvre la recherche « Aller à… ». */
  protected onGotoShortcut(event: Event): void {
    event.preventDefault();
    this.openGoto();
  }

  /** Ouvre « Aller à… » : recherche clavier d'une page autorisée, au menu ou non. */
  protected openGoto(): void {
    const template = this.gotoTemplate();
    if (!template) return;
    this.gotoQuery.set('');
    this.gotoIndex.set(0);
    const shell = this.host.nativeElement.querySelector<HTMLElement>('.allegria-shell');
    shell?.setAttribute('inert', '');
    this.dialogs
      .open(template, { label: 'Aller à…', size: 's' })
      .pipe(finalize(() => shell?.removeAttribute('inert')))
      .subscribe();
    setTimeout(() => document.querySelector<HTMLInputElement>('.goto-input')?.focus());
  }

  protected onGotoKeydown(event: KeyboardEvent, observer: { complete: () => void }): void {
    const results = this.gotoResults();
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.gotoIndex.set(Math.min(this.gotoIndex() + 1, results.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.gotoIndex.set(Math.max(this.gotoIndex() - 1, 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const page = results[this.gotoIndex()];
      if (page) this.chooseGoto(page, observer);
    }
  }

  protected chooseGoto(page: PageEntry, observer: { complete: () => void }): void {
    observer.complete();
    this.closeMobileMenu();
    void this.router.navigateByUrl(page.path);
  }


  protected logout(): void {
    this.auth.logout();
  }

  constructor() {
    this.myAccess.load();
    effect(() => {
      const currentPageTitle = this.currentPageTitle();

      this.titleService.setTitle(`Alegria 2027 - ${currentPageTitle}`);
      this.isMobileMenuOpen.set(false);
    });
  }

  protected handleToggle(): void {
    this.expanded.update((value) => !value);
  }

  protected focusContent(event: Event): void {
    event.preventDefault();
    document.getElementById('contenu')?.focus();
  }

  protected toggleMobileMenu(): void {
    this.isMobileMenuOpen.update((value) => !value);
  }

  protected closeMobileMenu(): void {
    this.isMobileMenuOpen.set(false);
  }

  protected onMenuItemSelect(): void {
    this.closeMobileMenu();
  }

  private getRoutePath(): string {
    let route: ActivatedRouteSnapshot | undefined = this.router.routerState.snapshot.root;

    while (route?.firstChild) {
      route = route.firstChild;
    }

    return route?.routeConfig?.path ?? '';
  }

  private getRouteTitle(): string {
    let route: ActivatedRouteSnapshot | undefined = this.router.routerState.snapshot.root;

    while (route?.firstChild) {
      route = route.firstChild;
    }

    const routeTitle = route?.title;

    return typeof routeTitle === 'string' && routeTitle.trim().length > 0 ? routeTitle : 'Accueil';
  }
}
