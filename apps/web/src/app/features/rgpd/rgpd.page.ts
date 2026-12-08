import { Component, inject, OnInit, signal } from '@angular/core';
import { TuiTabs } from '@taiga-ui/kit';
import { SHARED_IMPORTS } from '../../shared/shared-imports';
import { RgpdAlertsTab } from './rgpd-alerts.tab';
import { RgpdApiService } from './rgpd-api.service';
import { RgpdJournalTab } from './rgpd-journal.tab';
import { RgpdRegistreTab } from './rgpd-registre.tab';
import { RgpdStatsTab } from './rgpd-stats.tab';

@Component({
  selector: 'app-rgpd-page',
  standalone: true,
  imports: [...SHARED_IMPORTS, TuiTabs, RgpdJournalTab, RgpdAlertsTab, RgpdStatsTab, RgpdRegistreTab],
  template: `
    <app-page-layout
      title="RGPD · Traçabilité"
      description="Qui a fait quoi, quand, sur quelles données : modifications et accès aux données sensibles."
    >
      @if (openAlerts() > 0 && tabIndex() !== 1) {
        <div class="alert-banner" role="status">
          <span class="text">
            <b>{{ openAlerts() }} alerte(s) à examiner</b>@if (openMessages()) { : {{ openMessages() }}}
          </span>
          <button tuiButton appearance="secondary" size="s" type="button" (click)="tabIndex.set(1)">Examiner</button>
        </div>
      }
      <tui-tabs [activeItemIndex]="tabIndex()" (activeItemIndexChange)="tabIndex.set($event)">
        <button tuiTab type="button">Journal</button>
        <button tuiTab type="button">
          Alertes
          @if (openAlerts() > 0) {
            <span tuiBadge size="s" appearance="negative">{{ openAlerts() }}</span>
          }
        </button>
        <button tuiTab type="button">Statistiques</button>
        <button tuiTab type="button">Registre</button>
      </tui-tabs>

      @if (tabIndex() === 0) {
        <app-rgpd-journal-tab />
      } @else if (tabIndex() === 1) {
        <app-rgpd-alerts-tab (changed)="refreshOpenAlerts()" />
      } @else if (tabIndex() === 2) {
        <app-rgpd-stats-tab />
      } @else {
        <app-rgpd-registre-tab />
      }
    </app-page-layout>
  `,
  styles: `
    .alert-banner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 14px;
      padding: 10px 14px;
      border-radius: 10px;
      border-left: 4px solid #f5a623;
      background: #fff3df;
      color: #7a4a00;
      font-size: 13px;
    }
  `,
})
export class RgpdPage implements OnInit {
  private readonly api = inject(RgpdApiService);

  readonly tabIndex = signal(0);
  readonly openAlerts = signal(0);
  readonly openMessages = signal('');

  ngOnInit(): void {
    this.refreshOpenAlerts();
  }

  refreshOpenAlerts(): void {
    this.api.summary().subscribe({
      next: (summary) => {
        this.openAlerts.set(summary.openAlerts);
        if (summary.openAlerts === 0) {
          this.openMessages.set('');
          return;
        }
        this.api.listAlerts('OPEN').subscribe({
          next: (result) =>
            this.openMessages.set(
              [...new Set(result.items.map((alert) => alert.message.toLowerCase()))].slice(0, 2).join(' · '),
            ),
          error: () => this.openMessages.set(''),
        });
      },
      error: () => this.openAlerts.set(0),
    });
  }
}
