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
      <tui-tabs [activeItemIndex]="tabIndex()" (activeItemIndexChange)="tabIndex.set($event)">
        <button tuiTab type="button">Journal</button>
        <button tuiTab type="button">
          Alertes
          @if (openAlerts() > 0) {
            <tui-badge
              status="error"
              [value]="openAlerts()"
              size="s"
            ></tui-badge>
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
})
export class RgpdPage implements OnInit {
  private readonly api = inject(RgpdApiService);

  readonly tabIndex = signal(0);
  readonly openAlerts = signal(0);

  ngOnInit(): void {
    this.refreshOpenAlerts();
  }

  refreshOpenAlerts(): void {
    this.api.summary().subscribe({
      next: (summary) => this.openAlerts.set(summary.openAlerts),
      error: () => this.openAlerts.set(0),
    });
  }
}
