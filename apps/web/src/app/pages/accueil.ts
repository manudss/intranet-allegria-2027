import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { DatePipe } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { MyAccessService } from '../core/my-access.service';
import { NAV_GROUPS, MENU_MODULES, filterMenu, routeRolesByPath } from '../layout-menu';

type HomeData = {
  name: string | null;
  tasks: { key: string; label: string; count: number; path: string }[];
  nextShift: { title: string; startAt: string; location: string | null } | null;
  news: { key: string; label: string; path: string }[];
  figures: { key: string; label: string; value: number; path: string }[];
};

/** Pages proposées en raccourci, dans cet ordre, si le compte y a droit (même règle que le menu). */
const SHORTCUT_PATHS = [
  '/inscriptions-familles',
  '/participants',
  '/benevoles',
  '/rassemblement',
  '/programme',
  '/jour-j',
  '/mon-profil',
  '/utilisateurs',
];

/**
 * Accueil : ce qui m'attend, selon mes droits. Priorité en haut (tâches et prochain créneau), puis
 * des cartes (nouveautés, chiffres, raccourcis). Chaque bloc n'apparaît que s'il a du contenu.
 */
@Component({
  selector: 'app-accueil',
  standalone: true,
  imports: [DatePipe, RouterLink],
  templateUrl: './accueil.html',
  styleUrl: './accueil.scss',
})
export class Accueil implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  private readonly myAccess = inject(MyAccessService);

  protected readonly data = signal<HomeData | null>(null);
  protected readonly failed = signal(false);
  protected readonly now = new Date();

  protected readonly greeting = computed(() => {
    const hour = this.now.getHours();
    const hello = hour < 18 ? 'Bonjour' : 'Bonsoir';
    const name = this.data()?.name;
    return name ? `${hello} ${name}` : hello;
  });

  protected readonly allClear = computed(() => {
    const d = this.data();
    return !!d && d.tasks.length === 0 && !d.nextShift;
  });

  /** Raccourcis : mêmes droits que le menu (rôles OU droit Voir du module). */
  protected readonly shortcuts = computed(() => {
    const rolesByPath = routeRolesByPath(this.router.config);
    const allowed = new Set(
      filterMenu(NAV_GROUPS, rolesByPath, (roles) => this.auth.hasAnyRole(roles), (path) => {
        const module = MENU_MODULES[path];
        return !module || !this.myAccess.loaded() ? null : this.myAccess.can(module, 'VIEW');
      }).flatMap((entry) => (entry.kind === 'group' ? entry.items : [entry])),
    );
    const items = [...allowed] as { label: string; path: string; icon?: string }[];
    return SHORTCUT_PATHS.map((p) => items.find((i) => i.path === p)).filter(
      (i): i is { label: string; path: string; icon?: string } => !!i,
    );
  });

  ngOnInit(): void {
    this.myAccess.load();
    this.http.get<HomeData>('/api/home').subscribe({
      next: (d) => this.data.set(d),
      error: () => this.failed.set(true),
    });
  }
}
