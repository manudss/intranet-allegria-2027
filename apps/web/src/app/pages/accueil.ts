import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { DatePipe, DecimalPipe } from '@angular/common';
import { TuiIcon } from '@taiga-ui/core';
import { TuiProgress } from '@taiga-ui/kit';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { configuredJitsiOrigin } from '../core/runtime-config';
import { MyAccessService } from '../core/my-access.service';
import { NAV_GROUPS, MENU_MODULES, filterMenu, routeRolesByPath } from '../layout-menu';

type Feed = { key: string; kind: string; label: string; at: string; path: string };
type HomeData = {
  name: string | null;
  event: { openDate: string; daysLeft: number };
  tasks: { key: string; label: string; count: number; path: string }[];
  nextShift: { title: string; startAt: string; location: string | null } | null;
  kpis: { key: string; label: string; value: number; target?: number; hint?: string; path: string }[];
  feed: Feed[];
  arrivals: Feed[];
  housing: {
    offered: { total: number; family: number; collective: number };
    needs: { total: number; youth: number; animators: number; volunteers: number };
    placed: { youth: number; animators: number; volunteers: number };
  } | null;
  gathering: {
    teamsTotal: number;
    teamsComplete: number;
    teamsWithoutGroup: number;
    groups: { id: number; name: string; category: string; persons: number; capacity: number }[];
  } | null;
  events: { id: number; title: string; eventDate: string; startTime: string; location: string | null }[];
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
  imports: [DatePipe, DecimalPipe, RouterLink, TuiIcon, ...TuiProgress],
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
  protected readonly visioConfigured = Boolean(configuredJitsiOrigin());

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

  /** Pourcentage borné entre 0 et 100, pour les jauges. */
  protected pct(value: number, total: number): number {
    return total > 0 ? Math.min(100, Math.round((value / total) * 100)) : 0;
  }

  protected readonly missingPlaces = computed(() => {
    const h = this.data()?.housing;
    return h ? Math.max(0, h.needs.total - h.offered.total) : 0;
  });

  /** Filtre du fil d'activité : tout, inscriptions, événements ou notes. */
  protected readonly feedFilter = signal<'all' | 'inscription' | 'événement' | 'note'>('all');
  protected readonly feedFilters = [
    { key: 'all', label: 'Tout' },
    { key: 'inscription', label: 'Inscriptions' },
    { key: 'événement', label: 'Événements' },
    { key: 'note', label: 'Notes' },
  ] as const;
  protected readonly feedShown = computed(() => {
    const f = this.feedFilter();
    const feed = this.data()?.feed ?? [];
    return f === 'all' ? feed : feed.filter((i) => (f === 'inscription' ? i.kind === 'inscription' || i.kind === 'candidature' : i.kind === f));
  });
  protected feedIcon(kind: string): string {
    return kind === 'événement' ? '@tui.calendar' : kind === 'note' ? '@tui.file-text' : '@tui.users';
  }

  /** Phases du bandeau : avancement des trois grands chantiers. */
  protected readonly phases = computed(() => {
    const d = this.data();
    if (!d) return [];
    const out: { label: string; pct: number }[] = [];
    const youth = d.kpis.find((k) => k.key === 'youth');
    if (youth?.target) out.push({ label: 'Inscriptions', pct: this.pct(youth.value, youth.target) });
    if (d.housing) out.push({ label: 'Hébergement', pct: this.pct(d.housing.placed.youth + d.housing.placed.animators + d.housing.placed.volunteers, d.housing.needs.total) });
    if (d.gathering) out.push({ label: 'Équipes', pct: this.pct(d.gathering.teamsComplete, d.gathering.teamsTotal) });
    return out;
  });

  protected readonly kpiColors: Record<string, string> = { families: 'r', youth: 'b', volunteers: 'g', housed: 'o' };
  protected readonly kpiIcons: Record<string, string> = { families: '@tui.house', youth: '@tui.users', volunteers: '@tui.heart-handshake', housed: '@tui.bed' };

  /** Couleur d'une jauge : rouge au-delà de la capacité, vert si complet, bleu sinon. */
  protected fillColor(value: number, total: number): string {
    return total > 0 && value > total ? 'r' : total > 0 && value >= total ? 'g' : 'b';
  }

  /** « il y a 12 min », « il y a 3 h », « hier »… */
  protected ago(iso: string): string {
    const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
    if (min < 60) return `il y a ${min} min`;
    if (min < 1440) return `il y a ${Math.round(min / 60)} h`;
    const days = Math.round(min / 1440);
    return days === 1 ? 'hier' : `il y a ${days} j`;
  }

  protected categoryLabel(category: string): string {
    return category === 'TA' ? 'TA' : category === 'ES' ? 'ES' : 'Mixte';
  }

  ngOnInit(): void {
    this.myAccess.load();
    this.http.get<HomeData>('/api/home').subscribe({
      next: (d) => this.data.set(d),
      error: () => this.failed.set(true),
    });
  }
}
