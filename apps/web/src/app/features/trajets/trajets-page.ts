import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TuiButton } from '@taiga-ui/core';
import { PageLayoutComponent } from '../../shared/ui-components';
import { TrajetsApiService } from './trajets.api';
import { TRAJET_STATUS_LABELS, TrajetItem } from './trajets.models';
import { formatDistance } from './trajet-math';

/** Liste des trajets à pied entre les lieux, avec durée et nombre de créneaux liés. */
@Component({
  selector: 'app-trajets-page',
  standalone: true,
  imports: [RouterLink, PageLayoutComponent, TuiButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-page-layout title="Trajets" description="Déplacements à pied des groupes entre deux lieux. Un trajet peut servir à plusieurs créneaux du planning.">
      <div class="head">
        <a tuiButton size="m" routerLink="/trajets/nouveau">Nouveau trajet</a>
      </div>
      @if (loading()) {
        <p class="hint">Chargement…</p>
      } @else if (error()) {
        <p class="hint" role="alert">Impossible de charger les trajets.</p>
      } @else if (!items().length) {
        <p class="hint">Aucun trajet pour l'instant.</p>
      } @else {
        <ul class="list">
          @for (t of items(); track t.id) {
            <li class="card">
              <a [routerLink]="['/trajets', t.id]" class="main">
                <strong>{{ t.name }}</strong>
                <span class="muted">{{ t.fromPlaceName }} → {{ t.toPlaceName }}</span>
                <span class="meta">
                  <span class="badge" [attr.data-status]="t.status">{{ statusLabel[t.status] }}</span>
                  <span>{{ distance(t.distanceM) }}</span>
                  @if (t.durationMinutes !== null) { <span>{{ t.durationMinutes }} min avec marge</span> }
                  <span>{{ t.sequenceCount ?? 0 }} créneau{{ (t.sequenceCount ?? 0) > 1 ? 'x' : '' }} lié{{ (t.sequenceCount ?? 0) > 1 ? 's' : '' }}</span>
                </span>
              </a>
            </li>
          }
        </ul>
      }
    </app-page-layout>
  `,
  styles: `
    .head { margin-bottom: 0.85rem; }
    .list { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.6rem; }
    .card { border: 1px solid var(--tui-border-normal); border-radius: 0.8rem; background: var(--tui-background-elevation-1); }
    .main { display: grid; gap: 0.25rem; padding: 0.8rem 0.9rem; color: inherit; text-decoration: none; min-height: 3rem; }
    .muted, .hint { color: var(--tui-text-secondary); }
    .meta { display: flex; flex-wrap: wrap; gap: 0.25rem 0.9rem; font-size: 0.85rem; }
    .badge { padding: 0.05rem 0.6rem; border-radius: 99px; background: var(--tui-background-neutral-1); font-weight: 600; }
    .badge[data-status='VALIDATED'] { background: #d8f0dc; color: #1d5e2b; }
    .badge[data-status='TO_SCOUT'] { background: #fde9c8; color: #7a4b00; }
  `,
})
export class TrajetsPageComponent implements OnInit {
  private readonly api = inject(TrajetsApiService);
  readonly statusLabel = TRAJET_STATUS_LABELS;
  readonly items = signal<TrajetItem[]>([]);
  readonly loading = signal(true);
  readonly error = signal(false);

  ngOnInit(): void {
    this.api.list().subscribe({
      next: (rows) => {
        this.items.set(rows);
        this.loading.set(false);
      },
      error: () => {
        this.error.set(true);
        this.loading.set(false);
      },
    });
  }

  distance(m: number | null): string {
    return formatDistance(m);
  }
}
