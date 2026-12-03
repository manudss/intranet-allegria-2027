import { DatePipe } from '@angular/common';
import { Component, computed, input, output, signal } from '@angular/core';
import { VolunteerShift, VolunteerTeam } from '../../models/models';
import { ALLEGRIA_2027_EVENT_DATES } from '../../shared/event-date-selector/event-date.config';
import { teamColor } from './team-colors';
import {
  DayGridLayout,
  DayGridOverflow,
  layoutDayGrid,
  shiftOverlapsDay,
  textMatchesSearch,
} from './shifts-planning.utils';

export type PlanningMode = 'multi' | 'day';
export type PlanningPhase = 'prepa' | 'event' | 'apres' | 'custom';

const PX_PER_HOUR = 44;
/** Vue « Plusieurs jours » : au-delà, les créneaux de la grappe se replient en « +N autres ». */
const MAX_VISIBLE_MULTI = 3;
/** Vue « Jour » : la colonne est pleine largeur, davantage de créneaux côte à côte restent lisibles. */
const MAX_VISIBLE_DAY = 6;

/**
 * Planning des créneaux, affichés comme des événements sur une grille horaire
 * (axe vertical des heures). « Plusieurs jours » : une colonne par jour ;
 * « Jour » : grille unique regroupant toutes les équipes. Les grappes trop
 * denses se replient derrière une pastille « +N autres » sous la colonne
 * (elle ne recouvre jamais un créneau), qui ouvre la liste des créneaux
 * masqués. Sélecteur de phases (prépa / rassemblement / après / jours choisis)
 * Les équipes non sélectionnées sont masquées
 * par défaut, ou estompées via « Autres équipes en estompé ». Les missions
 * transversales restent toujours visibles.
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
            [class.active]="mode() === 'day'"
            [attr.aria-selected]="mode() === 'day'"
            (click)="modeChange.emit('day')"
          >
            Jour
          </button>
          <button
            type="button"
            role="tab"
            [class.active]="mode() === 'multi'"
            [attr.aria-selected]="mode() === 'multi'"
            (click)="modeChange.emit('multi')"
          >
            Plusieurs jours
          </button>
        </div>

        <div class="pl-phases" role="group" aria-label="Période affichée">
          <button type="button" [class.active]="phase() === 'prepa'" (click)="setPhase('prepa')">Prépa avant</button>
          <button type="button" [class.active]="phase() === 'event'" (click)="setPhase('event')">Rassemblement</button>
          <button type="button" [class.active]="phase() === 'apres'" (click)="setPhase('apres')">Après</button>
          <button type="button" [class.active]="phase() === 'custom'" (click)="setPhase('custom')">Jours choisis ▾</button>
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

      @if (phase() === 'custom') {
        <div class="pl-custom" role="group" aria-label="Choisir les jours affichés">
          @for (d of days(); track d) {
            <label class="pl-customday" [class.on]="customDays().includes(d)">
              <input
                type="checkbox"
                [checked]="customDays().includes(d)"
                (change)="toggleCustomDay(d)"
              />
              {{ d | date: 'EEE d MMM' }}
            </label>
          }
        </div>
      }

      <div class="pl-scroll">
        <div class="pl-gridwrap">
          <div class="pl-axis" [style.height.px]="gridHeight()">
            @for (hour of hourTicks(); track hour) {
              <span class="pl-tick" [style.top.px]="(hour - bounds().start) * pxPerHour">
                {{ hour }}h
              </span>
            }
          </div>
          <div class="pl-days" [style.grid-template-columns]="gridColumns()">
            @for (d of gridDays(); track d) {
              <div class="pl-daycol">
                <h3>
                  {{ d | date: 'EEE d MMM' }}
                  <span class="pl-phase" [attr.data-phase]="phaseOfDay(d)">{{ phaseLabel(phaseOfDay(d)) }}</span>
                </h3>
                @let layout = layoutFor(d);
                <div class="pl-daybody" [style.height.px]="gridHeight()">
                  @for (hour of hourTicks(); track hour) {
                    <span class="pl-hourline" [style.top.px]="(hour - bounds().start) * pxPerHour"></span>
                  }
                  @for (card of layout.cards; track card.shift.id) {
                    <div
                      class="pl-card"
                      [class.dimmed]="isDimmed(card.shift) || isSearchDimmed(card.shift)"
                      [style.top.px]="(card.startHour - bounds().start) * pxPerHour + 1"
                      [style.height.px]="cardHeight(card)"
                      [style.left.%]="(card.lane * 100) / card.lanes"
                      [style.width.%]="100 / card.lanes"
                      [style.background]="cardColor(card.shift).soft"
                      [style.border-left-color]="cardColor(card.shift).base"
                      [style.color]="cardColor(card.shift).onSoft"
                      (click)="shiftSelected.emit(card.shift)"
                      (keydown.enter)="shiftSelected.emit(card.shift)"
                      (keydown.space)="shiftSelected.emit(card.shift); $event.preventDefault()"
                      tabindex="0"
                      role="button"
                    >
                      <span class="pl-time">
                        {{ card.shift.startAt | date: 'HH:mm' }}–{{ card.shift.endAt | date: 'HH:mm' }}
                      </span>
                      <span class="pl-title">{{ missionTitle(card.shift) }}</span>
                      <span class="pl-team">
                        <span class="pl-dot" [style.background]="cardColor(card.shift).base"></span>
                        {{ teamName(card.shift) }}
                      </span>
                      <span class="pl-fill">
                        {{ card.shift.activeAssignmentsCount ?? 0 }}/{{ card.shift.capacity ?? '—' }}
                      </span>
                    </div>
                  }
                </div>
                @for (ov of layout.overflows; track $index) {
                  <button
                    type="button"
                    class="pl-more"
                    [class.open]="overflowOpen() === overflowKey(d, $index)"
                    [class.dimmed]="overflowSearchDimmed(ov)"
                    (click)="toggleOverflow(d, $index)"
                  >
                    +{{ ov.count }} autre{{ ov.count > 1 ? 's' : '' }} · {{ fmtHour(ov.fromHour) }}–{{ fmtHour(ov.toHour) }}
                  </button>
                  @if (overflowOpen() === overflowKey(d, $index)) {
                    <div class="pl-pop" role="dialog" [attr.aria-label]="'Créneaux masqués du ' + (d | date: 'd MMM')">
                      <h4>{{ ov.count }} autre{{ ov.count > 1 ? 's' : '' }} créneau{{ ov.count > 1 ? 'x' : '' }} · {{ d | date: 'EEE d MMM' }}</h4>
                      @for (shift of ov.shifts; track shift.id) {
                        <button type="button" class="pl-popitem" (click)="pickOverflow(shift)">
                          <span class="pl-dot" [style.background]="cardColor(shift).base"></span>
                          <span class="pl-poptime">{{ shift.startAt | date: 'HH:mm' }}–{{ shift.endAt | date: 'HH:mm' }}</span>
                          <span class="pl-poptitle">{{ missionTitle(shift) }}</span>
                          <span class="pl-popteam">{{ teamName(shift) }}</span>
                          <span class="pl-popfill">{{ shift.activeAssignmentsCount ?? 0 }}/{{ shift.capacity ?? '—' }}</span>
                        </button>
                      }
                    </div>
                  }
                }
              </div>
            }
          </div>
        </div>
        @if (!gridDays().length) {
          <p class="pl-empty-day">Aucun jour à afficher pour cette période.</p>
        }
      </div>
    </section>
  `,
  styles: [`
    .planning { display: grid; gap: 0.6rem; }
    .pl-head {
      display: flex;
      align-items: center;
      gap: 0.6rem 1.5rem;
      flex-wrap: wrap;
      background: var(--tui-background-base, #fff);
      border: 1px solid var(--tui-border-normal, #e3dbe3);
      border-radius: 1rem;
      padding: 0.6rem 0.9rem;
      margin-block-end: 0.9rem;
    }
    .pl-mode, .pl-phases {
      display: inline-flex;
      border: 1px solid var(--tui-border-normal, rgba(0,0,0,0.12));
      border-radius: 999px;
      overflow: hidden;
    }
    .pl-mode button, .pl-phases button {
      border: 0;
      background: #fff;
      padding: 0.4rem 0.9rem;
      font-size: 0.82rem;
      cursor: pointer;
      color: inherit;
      white-space: nowrap;
    }
    .pl-mode button.active, .pl-phases button.active {
      background: var(--tui-background-accent-1, #d4294f);
      color: #fff;
      font-weight: 700;
    }
    .pl-daynav { display: inline-flex; align-items: center; gap: 0.75rem; text-transform: capitalize; }
    .pl-navbtn {
      border: 1px solid var(--tui-border-normal, rgba(0,0,0,0.12));
      background: #fff;
      border-radius: 50%;
      width: 1.8rem;
      height: 1.8rem;
      cursor: pointer;
    }
    .pl-others { display: inline-flex; align-items: center; gap: 0.4rem; font-size: 0.82rem; cursor: pointer; margin-left: auto; }
    .pl-custom {
      display: flex;
      gap: 0.45rem;
      flex-wrap: wrap;
      background: var(--tui-background-base, #fff);
      border: 1px solid var(--tui-border-normal, #e3dbe3);
      border-radius: 1rem;
      padding: 0.5rem 0.9rem;
      margin-block-end: 0.9rem;
    }
    .pl-customday {
      display: inline-flex;
      align-items: center;
      gap: 0.3rem;
      border: 1px solid var(--tui-border-normal, #e3dbe3);
      border-radius: 999px;
      padding: 0.15rem 0.6rem;
      font-size: 0.78rem;
      background: #fff;
      cursor: pointer;
      text-transform: capitalize;
      opacity: 0.65;
    }
    .pl-customday.on { opacity: 1; border-color: var(--tui-background-accent-1, #d4294f); font-weight: 600; }
    .pl-scroll { overflow-x: auto; }
    .pl-gridwrap { display: flex; gap: 0.4rem; align-items: flex-start; }
    .pl-axis { position: relative; width: 2.4rem; flex: none; }
    .pl-tick {
      position: absolute;
      right: 0.25rem;
      transform: translateY(-0.5em);
      font-size: 0.7rem;
      color: var(--tui-text-tertiary, rgba(0,0,0,0.45));
    }
    .pl-days { display: grid; gap: 0.5rem; align-items: start; flex: 1; min-width: 0; }
    .pl-daycol {
      background: #fff;
      border-radius: 0.75rem;
      padding: 0.5rem;
      display: grid;
      gap: 0.4rem;
      align-content: start;
      min-width: 0;
    }
    .pl-daycol h3 {
      margin: 0;
      font-size: 0.82rem;
      font-weight: 600;
      text-transform: capitalize;
      display: flex;
      align-items: center;
      gap: 0.4rem;
      flex-wrap: wrap;
    }
    .pl-phase {
      font-size: 0.62rem;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--tui-text-tertiary, #9a8fa0);
    }
    .pl-daybody { position: relative; }
    .pl-hourline {
      position: absolute;
      left: 0;
      right: 0;
      border-top: 1px solid #f5f1f5;
      pointer-events: none;
    }
    .pl-card {
      position: absolute;
      border-left: 4px solid transparent;
      border-radius: 0.5rem;
      padding: 0.25rem 0.45rem;
      display: grid;
      gap: 0.1rem;
      font-size: 0.75rem;
      cursor: pointer;
      min-width: 0;
      overflow: hidden;
      box-sizing: border-box;
    }
    .pl-card:hover { filter: brightness(0.97); }
    .pl-card.dimmed { opacity: 0.45; }
    .pl-more.dimmed { opacity: 0.45; }
    .pl-time { font-weight: 700; white-space: nowrap; }
    .pl-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .pl-team { display: inline-flex; align-items: center; gap: 0.3rem; font-weight: 600; white-space: nowrap; overflow: hidden; }
    .pl-dot { width: 0.55rem; height: 0.55rem; border-radius: 50%; flex: none; }
    .pl-fill { font-variant-numeric: tabular-nums; opacity: 0.8; }
    .pl-more {
      border: 1.5px dashed var(--tui-background-accent-1, #d4294f);
      color: var(--tui-background-accent-1, #d4294f);
      background: #fff;
      border-radius: 0.5rem;
      font-size: 0.72rem;
      font-weight: 800;
      padding: 0.2rem 0.3rem;
      cursor: pointer;
      width: 100%;
    }
    .pl-more.open { background: var(--tui-background-accent-1, #d4294f); color: #fff; }
    .pl-pop {
      position: absolute;
      z-index: 6;
      background: #fff;
      border: 1px solid var(--tui-border-normal, #e3dbe3);
      border-radius: 0.75rem;
      box-shadow: 0 8px 28px rgba(31, 26, 29, 0.18);
      padding: 0.5rem;
      min-width: 240px;
      max-width: 320px;
      display: grid;
      gap: 0.15rem;
    }
    .pl-pop h4 {
      margin: 0 0 0.25rem;
      font-size: 0.78rem;
      color: var(--tui-background-accent-1, #b3264b);
      text-transform: capitalize;
    }
    .pl-popitem {
      display: grid;
      grid-template-columns: auto auto 1fr auto auto;
      gap: 0.4rem;
      align-items: center;
      border: 0;
      border-top: 1px solid #f5f1f5;
      background: none;
      padding: 0.3rem 0.15rem;
      font-size: 0.75rem;
      cursor: pointer;
      text-align: left;
    }
    .pl-popitem:hover { background: var(--tui-background-neutral-1, #faf7fa); }
    .pl-poptime { font-weight: 700; white-space: nowrap; }
    .pl-poptitle { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .pl-popteam { color: var(--tui-text-tertiary, #8d8390); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .pl-popfill { font-variant-numeric: tabular-nums; opacity: 0.75; }
    .pl-empty-day { padding: 1rem; color: var(--tui-text-tertiary, rgba(0,0,0,0.4)); }
    @media (max-width: 640px) {
      .pl-daycol { min-width: 150px; }
      .pl-days { grid-auto-columns: minmax(150px, 1fr); }
      .pl-head { gap: 0.5rem; }
      .pl-others { margin-left: 0; }
    }
  `],
})
export class ShiftsPlanningComponent {
  readonly shifts = input.required<readonly VolunteerShift[]>();
  readonly teams = input.required<readonly VolunteerTeam[]>();
  /** null = toutes les équipes. */
  readonly selectedTeamIds = input<readonly number[] | null>(null);
  /** Tous les jours de la fenêtre festival (prépa et rangement compris). */
  readonly days = input.required<readonly string[]>();
  readonly mode = input.required<PlanningMode>();
  /** Jour affiché en mode « Jour » (YYYY-MM-DD). */
  readonly day = input.required<string>();
  /** Recherche en direct : les créneaux qui ne correspondent pas sont estompés, pas masqués. */
  readonly search = input<string>('');

  readonly modeChange = output<PlanningMode>();
  readonly dayChange = output<string>();
  readonly shiftSelected = output<VolunteerShift>();

  readonly showOthers = signal(false);
  readonly phase = signal<PlanningPhase>('event');
  readonly customDays = signal<readonly string[]>([]);
  /** Clé du pop-up « +N autres » ouvert (un seul à la fois), null = aucun. */
  readonly overflowOpen = signal<string | null>(null);
  readonly pxPerHour = PX_PER_HOUR;

  private readonly config = ALLEGRIA_2027_EVENT_DATES;

  /** Jours de la grille : ceux de la phase choisie (ou la liste personnalisée). */
  readonly visibleDays = computed<readonly string[]>(() => {
    const all = this.days();
    switch (this.phase()) {
      case 'prepa':
        return all.filter((d) => d < this.config.startDate);
      case 'event':
        return all.filter((d) => d >= this.config.startDate && d <= this.config.endDate);
      case 'apres':
        return all.filter((d) => d > this.config.endDate);
      case 'custom': {
        const chosen = this.customDays();
        return chosen.length ? all.filter((d) => chosen.includes(d)) : all;
      }
    }
  });

  /** Colonnes de la grille : les jours de la phase, ou le seul jour affiché en mode « Jour ». */
  readonly gridDays = computed<readonly string[]>(() =>
    this.mode() === 'day' ? [this.day()] : this.visibleDays(),
  );

  readonly gridColumns = computed(
    () => `repeat(${Math.max(1, this.gridDays().length)}, minmax(150px, 1fr))`,
  );

  /** Grilles calculées par jour affiché. */
  readonly layouts = computed(() => {
    const maxVisible = this.mode() === 'day' ? MAX_VISIBLE_DAY : MAX_VISIBLE_MULTI;
    const map = new Map<string, DayGridLayout>();
    for (const d of this.gridDays()) {
      map.set(d, layoutDayGrid(this.shiftsForDay(d), d, maxVisible));
    }
    return map;
  });

  /** Bornes horaires communes à toutes les colonnes, marge d'une heure, bornées à [0, 24]. */
  readonly bounds = computed(() => {
    let min = 24;
    let max = 0;
    for (const layout of this.layouts().values()) {
      for (const card of layout.cards) {
        min = Math.min(min, card.startHour);
        max = Math.max(max, card.endHour);
      }
      for (const ov of layout.overflows) {
        min = Math.min(min, ov.fromHour);
        max = Math.max(max, ov.toHour);
      }
    }
    if (min > max) return { start: 7, end: 20 };
    return {
      start: Math.max(0, Math.floor(min) - 1),
      end: Math.min(24, Math.ceil(max) + 1),
    };
  });

  readonly gridHeight = computed(() => (this.bounds().end - this.bounds().start) * PX_PER_HOUR);
  readonly hourTicks = computed(() => {
    const { start, end } = this.bounds();
    const ticks: number[] = [];
    for (let hour = start; hour <= end; hour++) ticks.push(hour);
    return ticks;
  });

  layoutFor(day: string): DayGridLayout {
    return this.layouts().get(day) ?? { cards: [], overflows: [] };
  }

  overflowKey(day: string, index: number): string {
    return `${day}:${index}`;
  }

  toggleOverflow(day: string, index: number): void {
    const key = this.overflowKey(day, index);
    this.overflowOpen.set(this.overflowOpen() === key ? null : key);
  }

  pickOverflow(shift: VolunteerShift): void {
    this.overflowOpen.set(null);
    this.shiftSelected.emit(shift);
  }

  setPhase(phase: PlanningPhase): void {
    this.phase.set(phase);
    if (this.mode() === 'day') {
      const first = this.visibleDays()[0];
      if (first && first !== this.day()) this.dayChange.emit(first);
    }
  }

  toggleCustomDay(day: string): void {
    const current = this.customDays();
    this.customDays.set(
      current.includes(day) ? current.filter((d) => d !== day) : [...current, day].sort(),
    );
  }

  phaseOfDay(day: string): PlanningPhase {
    if (day < this.config.startDate) return 'prepa';
    if (day > this.config.endDate) return 'apres';
    return 'event';
  }

  phaseLabel(phase: PlanningPhase): string {
    switch (phase) {
      case 'prepa':
        return 'Prépa';
      case 'apres':
        return 'Après';
      default:
        return 'Rassemblement';
    }
  }

  /** Correspondance recherche d'un créneau : titre de mission, équipe, lieu. */
  private matchesSearch(shift: VolunteerShift): boolean {
    return textMatchesSearch(
      this.search(),
      shift.mission?.title,
      shift.mission?.volunteerTeam?.name,
      shift.location ?? shift.mission?.location,
    );
  }

  isSearchDimmed(shift: VolunteerShift): boolean {
    return !this.matchesSearch(shift);
  }

  /** Pastille « +N autres » estompée quand aucun de ses créneaux ne correspond à la recherche. */
  overflowSearchDimmed(overflow: DayGridOverflow): boolean {
    return this.search().trim().length > 0 && !overflow.shifts.some((shift) => this.matchesSearch(shift));
  }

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

  cardHeight(card: { startHour: number; endHour: number }): number {
    const duration = Math.max(0.5, card.endHour - card.startHour);
    return Math.max(28, duration * PX_PER_HOUR - 3);
  }

  fmtHour(hour: number): string {
    const h = Math.floor(hour);
    const m = Math.round((hour - h) * 60);
    return `${h}:${String(m).padStart(2, '0')}`;
  }

  cardColor(shift: VolunteerShift) {
    return teamColor(shift.mission?.volunteerTeamId ?? null);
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
