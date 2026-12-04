import { Component, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TuiButton } from '@taiga-ui/core';
import { MODULE_LABELS, moduleOfPath } from '../core/route-modules';

@Component({
  standalone: true,
  imports: [RouterLink, TuiButton],
  templateUrl: './status-pages.html',
  styleUrls: ['./status-pages.scss'],
})
export class UnauthorizedPage {
  private readonly http = inject(HttpClient);
  private readonly from = inject(ActivatedRoute).snapshot.queryParamMap.get('from');
  /** Module demandable : déduit de la page refusée (null si on ne sait pas). */
  protected readonly module = this.from ? moduleOfPath(this.from) : null;
  protected readonly moduleLabel = this.module ? MODULE_LABELS[this.module] : null;
  protected readonly state = signal<'idle' | 'sending' | 'sent' | 'error'>('idle');

  protected requestAccess(): void {
    if (!this.module) return;
    this.state.set('sending');
    this.http
      .post('/api/access/requests', { module: this.module, pagePath: this.from?.split('?')[0] })
      .subscribe({
        next: () => this.state.set('sent'),
        error: () => this.state.set('error'),
      });
  }
}
