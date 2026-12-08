import { Component, inject, OnInit, output, signal } from '@angular/core';
import { SelectFieldComponent, SelectOption } from '../../shared/select-field.component';
import { SHARED_IMPORTS } from '../../shared/shared-imports';
import { RgpdAlert, RgpdAlertStatus, RgpdApiService } from './rgpd-api.service';
import { RGPD_ALERT_STATUS_LABELS, rgpdActorLabel, rgpdFormatDateTime, rgpdRuleLabel } from './rgpd.labels';

@Component({
  selector: 'app-rgpd-alerts-tab',
  standalone: true,
  imports: [...SHARED_IMPORTS, SelectFieldComponent],
  templateUrl: './rgpd-alerts.tab.html',
  styleUrls: ['./rgpd.tab.scss'],
})
export class RgpdAlertsTab implements OnInit {
  private readonly api = inject(RgpdApiService);

  readonly changed = output<void>();

  readonly statusLabels = RGPD_ALERT_STATUS_LABELS;
  readonly formatDateTime = rgpdFormatDateTime;
  readonly ruleLabel = rgpdRuleLabel;
  readonly statusOptions: SelectOption<RgpdAlertStatus | 'ALL'>[] = [
    { value: 'OPEN', label: 'À examiner' },
    { value: 'RESOLVED', label: 'Traitées' },
    { value: 'FALSE_POSITIVE', label: 'Fausses alertes' },
    { value: 'ALL', label: 'Toutes' },
  ];

  readonly items = signal<RgpdAlert[]>([]);
  readonly total = signal(0);
  readonly loading = signal(true);
  readonly busyId = signal<number | null>(null);
  readonly statusFilter = signal<RgpdAlertStatus | ''>('OPEN');

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.api.listAlerts(this.statusFilter()).subscribe({
      next: (result) => {
        this.items.set(result.items);
        this.total.set(result.total);
        this.loading.set(false);
      },
      error: () => {
        this.items.set([]);
        this.total.set(0);
        this.loading.set(false);
      },
    });
  }

  onStatusChange(value: string | null): void {
    this.setFilter(value === null || value === 'ALL' ? '' : (value as RgpdAlertStatus));
  }

  setFilter(status: RgpdAlertStatus | ''): void {
    this.statusFilter.set(status);
    this.load();
  }

  mark(alert: RgpdAlert, status: RgpdAlertStatus): void {
    this.busyId.set(alert.id);
    this.api.updateAlertStatus(alert.id, status).subscribe({
      next: () => {
        this.busyId.set(null);
        this.changed.emit();
        this.load();
      },
      error: () => this.busyId.set(null),
    });
  }

  actorEmail(alert: RgpdAlert): string {
    return rgpdActorLabel(alert.user);
  }

  isOpen(alert: RgpdAlert): boolean {
    return alert.status === 'OPEN';
  }
}
