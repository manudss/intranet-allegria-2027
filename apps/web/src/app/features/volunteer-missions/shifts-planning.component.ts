import { DatePipe } from '@angular/common';
import { Component, computed, input, output, signal } from '@angular/core';
import { VolunteerShift, VolunteerTeam } from '../../models/models';
import { teamColor } from './team-colors';
import {
  clusterShiftLanes,
  dayKeyOf,
  decimalHourOf,
  ShiftLane,
  shiftOverlapsDay,
} from './shifts-planning.utils';

export type PlanningMode = 'multi' | 'day';

const PX_PER_HOUR = 44;

/**
 * Planning des créneaux, affichés comme des événements.
 * - « Plusieurs jours » : une colonne par jour, les chevauchements côte à côte.
 * - « Jour » : une colonne par équipe sélectionnée, axe horaire vertical,
 *   navigation jour précédent/suivant.
 * Les équipes non sélectionnées sont masquées par défaut, ou estompées via le
 * commutateur « Autres équipes en estompé ». Chaque créneau porte le nom et la
 * couleur de son équipe.
 */
@Component({
  selector: 'app-shifts-planning',
  standalone: true,
  imports: [DatePipe],
  template: `
    <section class="planning">
      <header class="pl-head">
        <div class="pl-mode" role="tablist" aria-label="Mode d'affichage du planning">
          <button
            type="button"
            role="tab"
            [class.active]="mode() === 'multi'"
            [attr.aria-selected]="mode() === 'multi'"
            (click)="modeChange.emit('multi')"
          >
            Plusieurs jours
          </button>
          <button
            type="button"
            role="tab"
            [class.active]="mode() === 'day'"
            [attr.aria-selected]="mode() === 'day'"
            (click)="modeChange.emit('day')"
          >
            Jour
          </button>
        </div>
        @if (mode() === 'day') {
          <div class="pl-daynav">
            <button type="button" class="pl-navbtn" (click)="shiftDay(-1)" aria-label="Jour précédent">←</button>
            <strong>{{ day() | date: 'EEEE d MMMM' }}</strong>
            <button type="button" class="pl-navbtn" (click)="shiftDay(1)" aria-label="Jour suivant">→</button>
          </div>
        }
        <label class="pl-others">
          <input
            type="checkbox"
            [checked]="showOthers()"
            (change)="showOthers.set($any($event.target).checked)"
          />
          Autres équipes en estompé
        </label>
      </header>

      @if (mode() === 'multi') {
        <div class="pl-scroll">
          <div class="pl-multiday" [style.grid-template-columns]="multiDayColumns()">
            @for (day of days(); track day) {
              <div class="pl-daycol">
                <h3>{{ day | date: 'EEE d MMM' }}</h3>
                @let dayShifts = shiftsForDay(day);
                @if (!dayShifts.length) {
                  <p class="pl-empty">—</p>
                } @else {
                  @for (cluster of clusterShiftLanes(dayShifts); track cluster[0].shift.id) {
                    <div
                      class="pl-cluster"
                      [style.grid-template-columns]="'repeat(' + cluster[0].lanes + ', 1fr)'"
                    >
                      @for (item of cluster; track item.shift.id) {
                        <div
                          class="pl-card"
                          [class.dimmed]="isDimmed(item.shift)"
                          [style.grid-column]="item.lane + 1"
                          [style.background]="cardColor(item.shift).soft"
                          [style.border-left-color]="cardColor(item.shift).base"
                          [style.color]="cardColor(item.shift).onSoft"
                          (click)="shiftSelected.emit(item.shift)"
                          (keydown.enter)="shiftSelected.emit(item.shift)"
                          (keydown.space)="shiftSelected.emit(item.shift); $event.preventDefault()"
                          tabindex="0"
                          role="button"
                        >
                          <span class="pl-time">
                            {{ item.shift.startAt | date: 'HH:mm' }}–{{ item.shift.endAt | date: 'HH:mm' }}
                          </span>
                          <span class="pl-title">{{ missionTitle(item.shift) }}</span>
                          <span class="pl-team">
                            <span class="pl-dot" [style.background]="cardColor(item.shift).base"></span>
                            {{ teamName(item.shift) }}
                          </span>
                          <span class="pl-fill">
                            {{ item.shift.activeAssignmentsCount ?? 0 }}/{{ item.shift.capacity ?? '—' }}
                          </span>
                        </div>
                      }
                    </div>
                  }
                }
              </div>
            }
          </div>
        </div>
      } @else {
        <div class="pl-scroll">
          <div class="pl-dayview">
            <div class="pl-axis" [style.height.px]="dayHeight()">
              @for (hour of hourTicks(); track hour) {
                <span class="pl-tick" [style.top.px]="(hour - bounds().start) * pxPerHour">
                  {{ hour }}h
                </span>
              }
            </div>
            @for (column of dayColumns(); track column.key) {
              <div class="pl-teamcol" [class.dimmed]="column.dimmed">
                <h3>
                  <span class="pl-dot" [style.background]="columnColor(column).base"></span>
                  {{ column.name }}
                </h3>
                <div class="pl-teambody" [style.height.px]="dayHeight()">
                  @for (item of columnLanes(column); track item.shift.id) {
                    <div
                      class="pl-card pl-card-day"
                      [class.dimmed]="column.dimmed"
                      [style.top.px]="cardTop(item.shift)"
                      [style.height.px]="cardHeight(item.shift)"
                      [style.left.%]="(item.lane * 100) / item.lanes"
                      [style.width.%]="100 / item.lanes"
                      [style.background]="cardColor(item.shift).soft"
                      [style.border-left-color]="cardColor(item.shift).base"
                      [style.color]="cardColor(item.shift).onSoft"
                      (click)="shiftSelected.emit(item.shift)"
                      (keydown.enter)="shiftSelected.emit(item.shift)"
                      (keydown.space)="shiftSelected.emit(item.shift); $event.preventDefault()"
                      tabindex="0"
                      role="button"
                    >
                      <span class="pl-time">
                        {{ item.shift.startAt | date: 'HH:mm' }}–{{ item.shift.endAt | date: 'HH:mm' }}
                      </span>
                      <span class="pl-title">{{ missionTitle(item.shift) }}</span>
                      <span class="pl-fill">
                        {{ item.shift.activeAssignmentsCount ?? 0 }}/{{ item.shift.capacity ?? '—' }}
                      </span>
                    </div>
                  }
                </div>
              </div>
            }
            @if (!dayColumns().length) {
              <p class="pl-empty-day">Aucune équipe à afficher ce jour.</p>
            }
          </div>
        </div>
      }
    </section>
  `,
  styles: [`
    .planning { display: grid; gap: 0.75rem; }
    .pl-head {
      display: flex;
      align-items: center;
      gap: 1rem;
      flex-wrap: wrap;
    }
    .pl-mode {
      display: inline-flex;
      border: 1px solid var(--tui-border-normal, rgba(0,0,0,0.12));
      border-radius: 999px;
      overflow: hidden;
    }
    .pl-mode button {
      border: 0;
      background: #fff;
      padding: 0.35rem 0.9rem;
      font-size: 0.85rem;
      cursor: pointer;
      color: inherit;
    }
    .pl-mode button.active {
      background: var(--tui-background-accent-1, #d4294f);
      color: #fff;
    }
    .pl-daynav { display: inline-flex; align-items: center; gap: 0.6rem; text-transform: capitalize; }
    .pl-navbtn {
      border: 1px solid var(--tui-border-normal, rgba(0,0,0,0.12));
      background: #fff;
      border-radius: 50%;
      width: 1.8rem;
      height: 1.8rem;
      cursor: pointer;
    }
    .pl-others { display: inline-flex; align-items: center; gap: 0.4rem; font-size: 0.85rem; cursor: pointer; }
    .pl-scroll { overflow-x: auto; }
    .pl-multiday { display: grid; gap: 0.5rem; align-items: start; }
    .pl-daycol {
      background: #fff;
      border-radius: 0.75rem;
      padding: 0.6rem;
      display: grid;
      gap: 0.5rem;
      align-content: start;
      min-height: 6rem;
    }
    .pl-daycol h3, .pl-teamcol h3 {
      margin: 0;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: capitalize;
      display: flex;
      align-items: center;
      gap: 0.35rem;
    }
    .pl-empty { color: var(--tui-text-tertiary, rgba(0,0,0,0.4)); margin: 0; text-align: center; }
    .pl-cluster { display: grid; gap: 0.35rem; }
    .pl-card {
      border-left: 4px solid transparent;
      border-radius: 0.5rem;
      padding: 0.35rem 0.5rem;
      display: grid;
      gap: 0.15rem;
      font-size: 0.78rem;
      cursor: pointer;
      min-width: 0;
    }
    .pl-card:hover { filter: brightness(0.97); }
    .pl-card.dimmed, .pl-teamcol.dimmed .pl-card { opacity: 0.45; }
    .pl-time { font-weight: 700; white-space: nowrap; }
    .pl-title { overflow: hidden; text-overflow: ellipsis; }
    .pl-team { display: inline-flex; align-items: center; gap: 0.3rem; font-weight: 600; }
    .pl-dot { width: 0.55rem; height: 0.55rem; border-radius: 50%; flex: none; }
    .pl-fill { font-variant-numeric: tabular-nums; opacity: 0.8; }
    .pl-dayview { display: flex; gap: 0.5rem; align-items: flex-start; }
    .pl-axis { position: relative; width: 2.5rem; flex: none; }
    .pl-tick {
      position: absolute;
      right: 0.25rem;
      transform: translateY(-0.5em);
      font-size: 0.7rem;
      color: var(--tui-text-tertiary, rgba(0,0,0,0.45));
    }
    .pl-teamcol {
      flex: 1 1 0;
      min-width: 140px;
      background: #fff;
      border-radius: 0.75rem;
      padding: 0.6rem;
    }
    .pl-teamcol.dimmed { opacity: 0.85; }
    .pl-teambody { position: relative; }
    .pl-card-day { position: absolute; overflow: hidden; }
    .pl-empty-day { padding: 1rem; color: var(--tui-text-tertiary, rgba(0,0,0,0.4)); }
    @media (max-width: 640px) {
      .pl-daycol, .pl-teamcol { min-width: 150px; }
      .pl-multiday { grid-auto-columns: minmax(150px, 1fr); }
      .pl-head { gap: 0.5rem; }
    }
  `],
})
export class ShiftsPlanningComponent {
  readonly shifts = input.required<readonly VolunteerShift[]>();
  readonly teams = input.required<readonly VolunteerTeam[]>();
  /** null = toutes les équipes. */
  readonly selectedTeamIds = input<readonly number[] | null>(null);
  /** Jours (YYYY-MM-DD) affichés en mode « Plusieurs jours ». */
  readonly days = input.required<readonly string[]>();
  readonly mode = input.required<PlanningMode>();
  /** Jour affiché en mode « Jour » (YYYY-MM-DD). */
  readonly day = input.required<string>();

  readonly modeChange = output<PlanningMode>();
  readonly dayChange = output<string>();
  readonly shiftSelected = output<VolunteerShift>();

  readonly showOthers = signal(false);
  readonly pxPerHour = PX_PER_HOUR;
  readonly clusterShiftLanes = clusterShiftLanes;

  /** Bornes horaires de la vue jour, calculées sur les heures bornées au jour affiché. */
  readonly bounds = computed(() => {
    const list = this.shiftsForDay(this.day());
    if (!list.length) return { start: 7, end: 20 };
    let min = 24;
    let max = 0;
    for (const shift of list) {
      const hours = this.dayHours(shift);
      min = Math.min(min, hours.start);
      max = Math.max(max, hours.end);
    }
    return {
      start: Math.max(0, Math.floor(min) - 1),
      end: Math.min(24, Math.ceil(max) + 1),
    };
  });
  readonly dayHeight = computed(() => (this.bounds().end - this.bounds().start) * PX_PER_HOUR);
  readonly hourTicks = computed(() => {
    const { start, end } = this.bounds();
    const ticks: number[] = [];
    for (let hour = start; hour <= end; hour++) ticks.push(hour);
    return ticks;
  });

  readonly multiDayColumns = computed(
    () => `repeat(${this.days().length}, minmax(150px, 1fr))`,
  );

  /** Colonnes du mode « Jour » : une par équipe sélectionnée (+ transversales le cas échéant). */
  readonly dayColumns = computed(() => {
    const selected = this.selectedTeamIds();
    const withShifts = new Set(
      this.shiftsForDay(this.day()).map((shift) => shift.mission?.volunteerTeamId ?? null),
    );
    const columns: { key: string; teamId: number | null; name: string; dimmed: boolean }[] = [];
    for (const team of this.teams()) {
      if (!withShifts.has(team.id)) continue;
      const isSelected = selected === null || selected.includes(team.id);
      if (!isSelected && !this.showOthers()) continue;
      columns.push({ key: `t${team.id}`, teamId: team.id, name: team.name, dimmed: !isSelected });
    }
    if (withShifts.has(null)) {
      columns.push({ key: 'transversal', teamId: null, name: 'Transversales', dimmed: false });
    }
    return columns;
  });

  isDimmed(shift: VolunteerShift): boolean {
    const selected = this.selectedTeamIds();
    if (selected === null) return false;
    const teamId = shift.mission?.volunteerTeamId ?? null;
    // Les missions transversales concernent tout le monde : jamais masquées ni estompées.
    return teamId !== null && !selected.includes(teamId);
  }

  shiftsForDay(day: string): VolunteerShift[] {
    return this.shifts().filter((shift) => {
      if (!shiftOverlapsDay(shift, day)) return false;
      if (this.isDimmed(shift) && !this.showOthers()) return false;
      return true;
    });
  }

  columnLanes(column: { teamId: number | null }): ShiftLane[] {
    const shifts = this.shiftsForDay(this.day()).filter(
      (shift) => (shift.mission?.volunteerTeamId ?? null) === column.teamId,
    );
    return clusterShiftLanes(shifts).flat();
  }

  /**
   * Heures d'un créneau bornées au jour affiché : un créneau commencé la veille
   * démarre à 0h, un créneau finissant le lendemain termine à 24h.
   */
  private dayHours(shift: VolunteerShift): { start: number; end: number } {
    const day = this.day();
    const start = dayKeyOf(shift.startAt) < day ? 0 : decimalHourOf(shift.startAt);
    const end = dayKeyOf(shift.endAt) > day ? 24 : decimalHourOf(shift.endAt);
    return { start, end };
  }

  cardTop(shift: VolunteerShift): number {
    return Math.max(0, this.dayHours(shift).start - this.bounds().start) * PX_PER_HOUR;
  }

  cardHeight(shift: VolunteerShift): number {
    const hours = this.dayHours(shift);
    const duration = Math.max(0.5, hours.end - hours.start);
    return Math.max(28, duration * PX_PER_HOUR - 3);
  }

  cardColor(shift: VolunteerShift) {
    return teamColor(shift.mission?.volunteerTeamId ?? null);
  }

  columnColor(column: { teamId: number | null }) {
    return teamColor(column.teamId);
  }

  teamName(shift: VolunteerShift): string {
    return shift.mission?.volunteerTeam?.name ?? 'Transversale';
  }

  missionTitle(shift: VolunteerShift): string {
    return shift.mission?.title ?? 'Mission';
  }

  shiftDay(delta: number): void {
    const date = new Date(`${this.day()}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + delta);
    this.dayChange.emit(date.toISOString().slice(0, 10));
  }
}
