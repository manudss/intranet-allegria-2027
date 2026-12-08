import { HttpClient, HttpParams } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';

export type RgpdFilter = 'ALL' | 'SENSITIVE' | 'EXPORT' | 'UPDATE';

export interface RgpdMobileEvent {
  id: number;
  createdAt: string;
  action: 'CREATE' | 'UPDATE' | 'DELETE' | 'VIEW' | 'EXPORT';
  category: string;
  entityType: string;
  entityId: number | null;
  detail: string | null;
  user: { id: number; email: string } | null;
}

interface EventsResult {
  items: RgpdMobileEvent[];
  total: number;
  retentionDays: number;
}

interface ByDayResult {
  days: { day: string; total: number }[];
}

export const RGPD_MOBILE_ACTIONS: Record<string, string> = {
  CREATE: 'Création',
  UPDATE: 'Modification',
  DELETE: 'Suppression',
  VIEW: 'Consultation',
  EXPORT: 'Export',
};

const CATEGORIES: Record<string, string> = {
  PARTICIPANTS: 'Participants',
  SANTE: 'Santé',
  BENEVOLES: 'Bénévoles',
  FAMILLES_ACCUEIL: "Familles d'accueil",
  AUTRE: 'Autre',
};

@Component({
  selector: 'app-rgpd-journal-page',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="rgpd">
      <a routerLink="/" class="back">‹ Retour</a>
      <h1>Traçabilité RGPD</h1>
      <p class="sub">
        Qui a consulté ou modifié les données.
        @if (retentionDays() > 0) {
          Conservation : {{ retentionDays() }} jours.
        }
      </p>

      <div class="chips" role="group" aria-label="Filtrer le journal">
        @for (f of filters; track f.key) {
          <button
            type="button"
            class="chip"
            [class.on]="filter() === f.key"
            (click)="select(f.key)"
          >
            {{ f.label }}
          </button>
        }
      </div>

      <div class="mini" aria-label="Activité des 14 derniers jours">
        @for (d of bars(); track d.day) {
          <i [style.height.%]="d.height" [title]="d.day + ' : ' + d.total"></i>
        }
      </div>

      @if (error()) {
        <p class="state" role="alert">Impossible de charger le journal.</p>
      } @else if (loading()) {
        <p class="state">Chargement…</p>
      } @else if (events().length === 0) {
        <p class="state">Aucun événement.</p>
      }
      @for (e of events(); track e.id) {
        <article class="ev" [class.sens]="e.category === 'SANTE'">
          <div class="top">
            <strong>{{ actionLabel(e.action) }}</strong>
            <span class="date">{{ when(e.createdAt) }}</span>
          </div>
          <div class="line">
            {{ categoryLabel(e.category) }} · {{ e.entityType }}@if (e.entityId !== undefined && e.entityId !== null) { #{{ e.entityId }} }
          </div>
          <div class="who">{{ e.user?.email ?? 'Système' }}</div>
        </article>
      }
    </section>
  `,
  styles: `
    .rgpd { padding: 16px; display: flex; flex-direction: column; gap: 12px; }
    .back { color: inherit; text-decoration: none; font-size: 14px; }
    h1 { font-size: 20px; margin: 0; }
    .sub { margin: 0; color: #777; font-size: 12.5px; }
    .chips { display: flex; gap: 8px; overflow-x: auto; }
    .chip { border: 1px solid #ececf1; background: #fff; border-radius: 16px; padding: 6px 13px; font-size: 12.5px; white-space: nowrap; }
    .chip.on { background: #d52f57; border-color: #d52f57; color: #fff; }
    .mini { display: flex; align-items: flex-end; gap: 4px; height: 56px; }
    .mini i { flex: 1; background: #d52f57; opacity: 0.8; border-radius: 3px 3px 0 0; min-height: 3px; }
    .ev { background: #fff; border: 1px solid #ececf1; border-radius: 12px; padding: 11px 13px; font-size: 13px; }
    .ev.sens { border-color: #f2c2cd; background: #fdf7f8; }
    .top { display: flex; justify-content: space-between; }
    .date, .who { color: #777; font-size: 11.5px; }
    .line { margin: 3px 0; }
    .state { color: #777; font-size: 13px; }
  `,
})
export class RgpdJournalPage {
  private readonly http = inject(HttpClient);

  readonly filters: { key: RgpdFilter; label: string }[] = [
    { key: 'ALL', label: 'Tout' },
    { key: 'SENSITIVE', label: 'Santé' },
    { key: 'EXPORT', label: 'Exports' },
    { key: 'UPDATE', label: 'Modifications' },
  ];
  readonly filter = signal<RgpdFilter>('ALL');
  readonly events = signal<RgpdMobileEvent[]>([]);
  readonly loading = signal(true);
  readonly error = signal(false);
  readonly retentionDays = signal(0);
  private readonly days = signal<{ day: string; total: number }[]>([]);
  readonly bars = computed(() => {
    const days = this.days();
    const max = Math.max(1, ...days.map((d) => d.total));
    return days.map((d) => ({ ...d, height: Math.max(6, Math.round((d.total / max) * 100)) }));
  });

  constructor() {
    this.load();
    this.http.get<ByDayResult>('/api/rgpd/stats/by-day').subscribe({
      next: (r) => this.days.set(r.days.slice(-14)),
      error: () => this.days.set([]),
    });
  }

  select(key: RgpdFilter): void {
    this.filter.set(key);
    this.load();
  }

  actionLabel(a: string): string {
    return RGPD_MOBILE_ACTIONS[a] ?? a;
  }

  categoryLabel(c: string): string {
    return CATEGORIES[c] ?? c;
  }

  when(value: string): string {
    const d = new Date(value);
    return Number.isNaN(d.getTime())
      ? '—'
      : d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  }

  private load(): void {
    let params = new HttpParams().set('limit', '30');
    const f = this.filter();
    if (f === 'SENSITIVE') params = params.set('category', 'SANTE');
    if (f === 'EXPORT') params = params.set('action', 'EXPORT');
    if (f === 'UPDATE') params = params.set('action', 'UPDATE');
    this.loading.set(true);
    this.error.set(false);
    this.http.get<EventsResult>('/api/rgpd/events', { params }).subscribe({
      next: (r) => {
        this.events.set(r.items);
        this.retentionDays.set(r.retentionDays);
        this.loading.set(false);
      },
      error: () => {
        this.error.set(true);
        this.loading.set(false);
      },
    });
  }
}
