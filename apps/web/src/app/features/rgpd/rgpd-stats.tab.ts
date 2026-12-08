import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { TuiDay, TuiDayRange } from '@taiga-ui/cdk';
import { TuiInputDateRange } from '@taiga-ui/kit';
import { forkJoin } from 'rxjs';
import { SHARED_IMPORTS } from '../../shared/shared-imports';
import {
  RgpdAlert,
  RgpdApiService,
  RgpdByDayResult,
  RgpdDistributionResult,
  RgpdHeatmapResult,
  RgpdSummary,
} from './rgpd-api.service';
import {
  RGPD_ACTION_LABELS,
  RGPD_CATEGORY_LABELS,
  rgpdActorLabel,
  rgpdFormatDateTime,
  rgpdRuleLabel,
} from './rgpd.labels';

const DAY_MS = 24 * 60 * 60 * 1000;
const HEATMAP_WEEKS = 53;

interface HeatCell {
  day: string;
  count: number;
  level: number;
}

@Component({
  selector: 'app-rgpd-stats-tab',
  standalone: true,
  imports: [...SHARED_IMPORTS, ...TuiInputDateRange],
  templateUrl: './rgpd-stats.tab.html',
  styleUrls: ['./rgpd.tab.scss'],
})
export class RgpdStatsTab implements OnInit {
  private readonly api = inject(RgpdApiService);

  readonly actionLabels = RGPD_ACTION_LABELS;
  readonly categoryLabels = RGPD_CATEGORY_LABELS;

  readonly loading = signal(true);
  readonly summary = signal<RgpdSummary | null>(null);
  readonly byDay = signal<RgpdByDayResult | null>(null);
  readonly heatmap = signal<RgpdHeatmapResult | null>(null);
  readonly distribution = signal<RgpdDistributionResult | null>(null);

  readonly recentAlerts = signal<RgpdAlert[]>([]);
  readonly ruleLabel = rgpdRuleLabel;
  readonly actorLabel = rgpdActorLabel;
  readonly formatDateTime = rgpdFormatDateTime;

  /** Période analysée : 30 derniers jours par défaut, modifiable avec le sélecteur de dates Taiga. */
  readonly period = signal<TuiDayRange | null>(
    new TuiDayRange(TuiDay.fromLocalNativeDate(new Date(Date.now() - 29 * DAY_MS)), TuiDay.currentLocal()),
  );
  readonly from = computed(() => this.dayOf(this.period()?.from));
  readonly to = computed(() => this.dayOf(this.period()?.to));

  readonly maxDayTotal = computed(() =>
    Math.max(1, ...(this.byDay()?.days.map((day) => day.total) ?? [1])),
  );

  readonly maxActionCount = computed(() =>
    Math.max(1, ...(this.distribution()?.byAction.map((row) => row.count) ?? [1])),
  );

  readonly heatCells = computed<HeatCell[]>(() => {
    const counts = new Map((this.heatmap()?.days ?? []).map((row) => [row.day, row.count]));
    const max = Math.max(1, ...(this.heatmap()?.days.map((row) => row.count) ?? [1]));
    const cells: HeatCell[] = [];
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const totalDays = HEATMAP_WEEKS * 7;
    for (let i = totalDays - 1; i >= 0; i -= 1) {
      const date = new Date(today.getTime() - i * DAY_MS);
      const key = this.isoDay(date);
      const count = counts.get(key) ?? 0;
      cells.push({ day: key, count, level: count === 0 ? 0 : Math.min(4, 1 + Math.floor((count / max) * 3.99)) });
    }
    return cells;
  });

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    forkJoin({
      summary: this.api.summary(),
      byDay: this.api.byDay(this.from(), this.to()),
      heatmap: this.api.heatmap(),
      distribution: this.api.distribution(this.from(), this.to()),
      alerts: this.api.listAlerts(''),
    }).subscribe({
      next: (result) => {
        this.summary.set(result.summary);
        this.byDay.set(result.byDay);
        this.heatmap.set(result.heatmap);
        this.distribution.set(result.distribution);
        this.recentAlerts.set(result.alerts.items.slice(0, 4));
        this.loading.set(false);
      },
      error: () => this.loading.set(false),
    });
  }

  setPeriod(period: TuiDayRange | null): void {
    this.period.set(period);
    if (period) this.load();
  }

  modificationsTrend(): string {
    const current = this.summary();
    if (!current) return '';
    const previous = current.modificationsPrevious;
    if (previous === 0) return current.modifications > 0 ? '+100 %' : 'stable';
    const delta = Math.round(((current.modifications - previous) / previous) * 100);
    return `${delta >= 0 ? '+' : ''}${delta} % vs semaine préc.`;
  }

  sensitiveBreakdown(): string {
    const current = this.summary();
    if (!current) return '';
    return current.sensitiveByCategory
      .map((row) => `${this.categoryLabels[row.category]} ${row.count}`)
      .join(' · ');
  }

  barHeight(count: number): number {
    return count === 0 ? 0 : Math.max(3, Math.round((count / this.maxDayTotal()) * 140));
  }

  /** Accès sensibles + exports : la part « orange » de la barre ; le reste (modifications) est rouge. */
  sensitiveCount(day: { sensitiveViews: number; exports: number }): number {
    return day.sensitiveViews + day.exports;
  }

  distWidth(count: number): number {
    return Math.max(2, Math.round((count / this.maxActionCount()) * 100));
  }

  distPercent(count: number): number {
    const total = (this.distribution()?.byAction ?? []).reduce((sum, row) => sum + row.count, 0);
    return total === 0 ? 0 : Math.round((count / total) * 100);
  }

  heatTooltip(cell: HeatCell): string {
    return `${cell.day} : ${cell.count} événement(s)`;
  }

  private dayOf(day: TuiDay | undefined): string {
    return day ? this.isoDay(day.toLocalNativeDate()) : '';
  }

  private isoDay(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
}
