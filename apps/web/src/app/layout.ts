import { Component, ElementRef, TemplateRef, effect, inject, signal, viewChild } from '@angular/core';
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
import { NAV_GROUPS } from './layout-menu';
import { filter, finalize, map, startWith } from 'rxjs';
import { AuthService } from './core/auth.service';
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
})
export class Layout {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);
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


  protected logout(): void {
    this.auth.logout();
  }

  constructor() {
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
