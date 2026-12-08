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
  user: { id: number; email: string; roles?: string[] } | null;
}

export interface RgpdMobileAlert {
  id: number;
  rule: string;
  severity: 'WARNING' | 'CRITICAL';
  status: 'OPEN' | 'RESOLVED' | 'FALSE_POSITIVE';
  message: string;
  createdAt: string;
  user: { id: number; email: string; roles?: string[] } | null;
}

interface AlertsResult {
  items: RgpdMobileAlert[];
  total: number;
}

interface SummaryResult {
  modifications: number;
  modificationsPrevious: number;
  sensitiveAccess: number;
  exports: number;
  openAlerts: number;
}

export type RgpdView = 'journal' | 'alerts' | 'stats';

interface EventsResult {
  items: RgpdMobileEvent[];
  total: number;
  retentionNote: string;
}

interface ByDayResult {
  days: { day: string; total: number }[];
}

export function rgpdMobileWho(user: { email: string; roles?: string[] } | null): string {
  if (!user) return 'Système';
  const roles = user.roles ?? [];
  return roles.length ? `${user.email} · ${roles.slice(0, 2).join(', ')}` : user.email;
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
        @if (retentionNote()) {
          {{ retentionNote() }}.
        }
      </p>

      @if (openAlerts() > 0 && view() !== 'alerts') {
        <div class="banner" role="status">
          <span><b>{{ openAlerts() }} alerte(s)</b> à examiner.</span>
          <button type="button" (click)="show('alerts')">Examiner</button>
        </div>
      }

      <nav class="tabs" aria-label="Sections RGPD">
        <button type="button" [class.on]="view() === 'journal'" (click)="show('journal')">Journal</button>
        <button type="button" [class.on]="view() === 'alerts'" (click)="show('alerts')">
          Alertes@if (openAlerts() > 0) { ({{ openAlerts() }}) }
        </button>
        <button type="button" [class.on]="view() === 'stats'" (click)="show('stats')">Stats</button>
      </nav>

      @if (view() === 'alerts') {
        @if (alerts().length === 0) {
          <p class="state">Aucune alerte à examiner.</p>
        }
        @for (a of alerts(); track a.id) {
          <article class="ev sens">
            <div class="top">
              <strong>{{ a.message }}</strong>
              <span class="date">{{ when(a.createdAt) }}</span>
            </div>
            <div class="who">{{ who(a.user) }}</div>
            <div class="row-actions">
              <button type="button" (click)="markAlert(a, 'RESOLVED')">Marquer traitée</button>
              <button type="button" (click)="markAlert(a, 'FALSE_POSITIVE')">Fausse alerte</button>
            </div>
          </article>
        }
      } @else if (view() === 'stats') {
        @if (summary(); as k) {
          <div class="kpis">
            <div><b>{{ k.modifications }}</b><span>Modifications · 7 j</span></div>
            <div><b>{{ k.sensitiveAccess }}</b><span>Accès sensibles · 7 j</span></div>
            <div><b>{{ k.exports }}</b><span>Exports · 7 j</span></div>
            <div class="warn"><b>{{ k.openAlerts }}</b><span>Alertes actives</span></div>
          </div>
        } @else {
          <p class="state">Chargement…</p>
        }
        <div class="mini" aria-label="Activité des 14 derniers jours">
          @for (d of bars(); track d.day) {
            <i [style.height.%]="d.height" [title]="d.day + ' : ' + d.total"></i>
          }
        </div>
      } @else {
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
          <div class="who">{{ who(e.user) }}</div>
        </article>
      }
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
    .banner { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 12px; border-left: 4px solid #f5a623; background: #fff3df; color: #7a4a00; border-radius: 8px; font-size: 13px; }
    .banner button, .row-actions button { border: 1px solid #ececf1; background: #fff; border-radius: 8px; padding: 6px 11px; font-size: 12.5px; }
    .tabs { display: flex; gap: 6px; }
    .tabs button { flex: 1; border: 1px solid #ececf1; background: #fff; border-radius: 10px; padding: 8px 6px; font-size: 13px; }
    .tabs button.on { background: #d52f57; border-color: #d52f57; color: #fff; }
    .row-actions { display: flex; gap: 8px; margin-top: 8px; }
    .kpis { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .kpis div { background: #fff; border: 1px solid #ececf1; border-radius: 12px; padding: 10px 12px; display: flex; flex-direction: column; }
    .kpis b { font-size: 22px; }
    .kpis span { color: #777; font-size: 11.5px; }
    .kpis .warn b { color: #b02240; }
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
  readonly retentionNote = signal('');
  readonly view = signal<RgpdView>('journal');
  readonly alerts = signal<RgpdMobileAlert[]>([]);
  readonly openAlerts = signal(0);
  readonly summary = signal<SummaryResult | null>(null);
  readonly who = rgpdMobileWho;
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
    this.loadSummary();
  }

  private loadSummary(): void {
    this.http.get<SummaryResult>('/api/rgpd/stats/summary').subscribe({
      next: (r) => {
        this.summary.set(r);
        this.openAlerts.set(r.openAlerts);
      },
      error: () => this.summary.set(null),
    });
  }

  private loadAlerts(): void {
    this.http
      .get<AlertsResult>('/api/rgpd/alerts', { params: new HttpParams().set('status', 'OPEN') })
      .subscribe({
        next: (r) => this.alerts.set(r.items),
        error: () => this.alerts.set([]),
      });
  }

  show(view: RgpdView): void {
    this.view.set(view);
    if (view === 'alerts') this.loadAlerts();
  }

  markAlert(alert: RgpdMobileAlert, status: 'RESOLVED' | 'FALSE_POSITIVE'): void {
    this.http.patch(`/api/rgpd/alerts/${alert.id}`, { status }).subscribe({
      next: () => {
        this.loadAlerts();
        this.loadSummary();
      },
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
        this.retentionNote.set(r.retentionNote);
        this.loading.set(false);
      },
      error: () => {
        this.error.set(true);
        this.loading.set(false);
      },
    });
  }
}
