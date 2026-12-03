import { CdkDragDrop, DragDropModule } from '@angular/cdk/drag-drop';
import { DatePipe } from '@angular/common';
import { Component, computed, input, output } from '@angular/core';
import { VolunteerShift, VolunteerShiftStatus } from '../../models/models';
import { RichTextComponent } from '../../shared/rich-text/rich-text.component';
import { teamTypeColor } from './team-colors';

export type KanbanColumnKey = 'apourvoir' | 'afaire' | 'encours' | 'complet';

export const KANBAN_COLUMNS: readonly { key: KanbanColumnKey; label: string }[] = [
  { key: 'apourvoir', label: 'À pourvoir' },
  { key: 'afaire', label: 'À faire' },
  { key: 'encours', label: 'En cours' },
  { key: 'complet', label: 'Complet' },
];

/** Colonne kanban d'un créneau ; les annulés ne sont pas affichés. */
export function kanbanColumnOf(shift: VolunteerShift): KanbanColumnKey | null {
  switch (shift.status) {
    case VolunteerShiftStatus.CANCELLED:
      return null;
    case VolunteerShiftStatus.IN_PROGRESS:
      return 'encours';
    case VolunteerShiftStatus.DONE:
    case VolunteerShiftStatus.NOT_DONE:
      return 'complet';
    case VolunteerShiftStatus.ASSIGNED:
      return 'afaire';
    case VolunteerShiftStatus.TODO:
    default: {
      const active = shift.activeAssignmentsCount ?? 0;
      const capacity = shift.capacity ?? 0;
      // « À pourvoir » : il reste des places ; « À faire » : l'équipe est au complet.
      return capacity > 0 && active >= capacity ? 'afaire' : 'apourvoir';
    }
  }
}

/** Statut appliqué quand une carte est déposée dans une colonne. */
export function kanbanStatusFor(column: KanbanColumnKey): VolunteerShiftStatus {
  switch (column) {
    case 'apourvoir':
      return VolunteerShiftStatus.TODO;
    case 'afaire':
      return VolunteerShiftStatus.ASSIGNED;
    case 'encours':
      return VolunteerShiftStatus.IN_PROGRESS;
    case 'complet':
      return VolunteerShiftStatus.DONE;
  }
}

/**
 * Kanban des créneaux (3e vue de la page Missions) : cartes colorées par équipe,
 * glisser-déposer entre colonnes pour changer le statut.
 */
@Component({
  selector: 'app-shifts-kanban',
  standalone: true,
  imports: [DragDropModule, DatePipe, RichTextComponent],
  template: `
    <section class="kanban" cdkDropListGroup>
      @for (column of columns; track column.key) {
        <div class="kb-col">
          <h3>
            {{ column.label }}
            <span class="kb-count">{{ byColumn()[column.key].length }}</span>
          </h3>
          <div
            class="kb-body"
            cdkDropList
            [id]="'kb-' + column.key"
            [cdkDropListData]="column.key"
            (cdkDropListDropped)="drop($event)"
          >
            @for (shift of byColumn()[column.key]; track shift.id) {
              <div
                class="kb-card"
                [class.readonly]="!canWrite()"
                cdkDrag
                [cdkDragDisabled]="!canWrite()"
                [cdkDragData]="shift"
                [style.background]="colorOf(shift).soft"
                [style.border-left-color]="colorOf(shift).base"
                [style.color]="colorOf(shift).onSoft"
                (click)="shiftSelected.emit(shift)"
                (keydown.enter)="shiftSelected.emit(shift)"
                (keydown.space)="shiftSelected.emit(shift); $event.preventDefault()"
                tabindex="0"
                role="button"
              >
                <span class="kb-time">
                  {{ shift.startAt | date: 'EEE d MMM HH:mm' }}–{{ shift.endAt | date: 'HH:mm' }}
                </span>
                <span class="kb-title">{{ shift.mission?.title ?? 'Mission' }}</span>
                @if (shift.mission?.description) {
                  <app-rich-text class="kb-desc" [text]="shift.mission!.description!" [clamp]="true" />
                }
                <span class="kb-team">
                  <span class="kb-dot" [style.background]="colorOf(shift).base"></span>
                  {{ shift.mission?.volunteerTeam?.name ?? 'Transversale' }}
                </span>
                <span class="kb-fill">
                  {{ shift.activeAssignmentsCount ?? 0 }}/{{ shift.capacity ?? '—' }} places
                </span>
              </div>
            } @empty {
              <p class="kb-empty">Aucun créneau</p>
            }
          </div>
        </div>
      }
    </section>
  `,
  styles: [`
    .kb-desc { font-size: 0.78rem; color: var(--tui-text-tertiary, #9a8fa0); }
    .kanban {
      display: grid;
      grid-template-columns: repeat(4, minmax(210px, 1fr));
      gap: 0.75rem;
      align-items: start;
      overflow-x: auto;
    }
    .kb-col {
      background: var(--tui-background-neutral-1, rgba(0,0,0,0.04));
      border-radius: 0.75rem;
      padding: 0.6rem;
      display: grid;
      gap: 0.5rem;
      align-content: start;
      min-height: 8rem;
    }
    .kb-col h3 {
      margin: 0;
      font-size: 0.85rem;
      font-weight: 600;
      display: flex;
      align-items: center;
      gap: 0.4rem;
    }
    .kb-count {
      background: var(--tui-background-base, #fff);
      border-radius: 999px;
      padding: 0 0.45rem;
      font-size: 0.75rem;
    }
    .kb-body { display: grid; gap: 0.5rem; min-height: 4rem; }
    .kb-card {
      background: var(--tui-background-base, #fff);
      border-left: 4px solid transparent;
      border-radius: 0.5rem;
      padding: 0.45rem 0.6rem;
      display: grid;
      gap: 0.15rem;
      font-size: 0.8rem;
      cursor: grab;
      box-shadow: 0 1px 2px rgba(31, 26, 29, 0.1);
    }
    .kb-card:active { cursor: grabbing; }
    .kb-card.readonly { cursor: pointer; }
    .kb-card.readonly:active { cursor: pointer; }
    .kb-time { font-weight: 700; text-transform: capitalize; }
    .kb-team { display: inline-flex; align-items: center; gap: 0.3rem; font-weight: 600; }
    .kb-dot { width: 0.55rem; height: 0.55rem; border-radius: 50%; }
    .kb-fill { font-variant-numeric: tabular-nums; opacity: 0.8; }
    .kb-empty { margin: 0; text-align: center; color: var(--tui-text-tertiary, rgba(0,0,0,0.4)); font-size: 0.8rem; }
    .cdk-drag-preview { box-shadow: 0 4px 12px rgba(31, 26, 29, 0.25); }
    .cdk-drag-placeholder { opacity: 0.3; }
    @media (max-width: 640px) {
      .kanban { grid-template-columns: repeat(4, minmax(240px, 75vw)); }
    }
  `],
})
export class ShiftsKanbanComponent {
  /** Créneaux à afficher (déjà filtrés sur les équipes sélectionnées par la page). */
  readonly shifts = input.required<readonly VolunteerShift[]>();
  /** Sans droits d'écriture : consultation seule, glisser-déposer désactivé. */
  readonly canWrite = input(true);
  readonly shiftSelected = output<VolunteerShift>();
  readonly statusChange = output<{ shift: VolunteerShift; status: VolunteerShiftStatus }>();

  readonly columns = KANBAN_COLUMNS;
  readonly colorOf = (shift: VolunteerShift) => teamTypeColor(shift.mission?.volunteerTeam?.typeId ?? null);

  readonly byColumn = computed(() => {
    const groups: Record<KanbanColumnKey, VolunteerShift[]> = {
      apourvoir: [],
      afaire: [],
      encours: [],
      complet: [],
    };
    for (const shift of this.shifts()) {
      const key = kanbanColumnOf(shift);
      if (key) groups[key].push(shift);
    }
    return groups;
  });

  drop(event: CdkDragDrop<KanbanColumnKey, KanbanColumnKey, VolunteerShift>): void {
    if (!this.canWrite()) return;
    const target = event.container.data;
    if (event.previousContainer.data === target) return;
    const shift = event.item.data;
    const status = kanbanStatusFor(target);
    if (shift.status !== status) {
      this.statusChange.emit({ shift, status });
    }
  }
}
