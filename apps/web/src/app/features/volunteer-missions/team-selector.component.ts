import { Component, computed, input, output } from '@angular/core';
import { VolunteerTeam } from '../../models/models';
import { teamColor } from './team-colors';

/**
 * Sélecteur d'équipes : carte en haut de la page Missions bénévoles.
 * Filtrage multi-équipes persisté par personne, raccourci « ★ Mes équipes »
 * (équipes dont la personne est membre ou coordinatrice).
 * Chaque équipe garde la même couleur automatique partout dans la page.
 */
@Component({
  selector: 'app-mission-team-selector',
  standalone: true,
  template: `
    <section class="team-selector" aria-label="Choisir les équipes affichées">
      <header class="ts-head">
        <h2 class="ts-title">Équipes</h2>
        <div class="ts-actions">
          <button
            type="button"
            class="ts-action"
            [class.active]="selectedTeamIds() === null"
            (click)="selectAll()"
          >
            Toutes
          </button>
          @if (myTeams().length) {
            <button
              type="button"
              class="ts-action ts-mine"
              [class.active]="isMineSelected()"
              (click)="selectMine()"
            >
              ★ Mes équipes ({{ myTeams().length }})
            </button>
          }
        </div>
      </header>
      <ul class="ts-chips">
        @for (team of sortedTeams(); track team.id) {
          <li>
            <button
              type="button"
              class="ts-chip"
              [class.selected]="isSelected(team.id)"
              [style.--team-color]="colorOf(team.id).base"
              [style.--team-color-soft]="colorOf(team.id).soft"
              [style.--team-color-on-soft]="colorOf(team.id).onSoft"
              (click)="toggle(team.id)"
              [attr.aria-pressed]="isSelected(team.id)"
            >
              <span class="ts-dot" aria-hidden="true"></span>
              <span class="ts-name">{{ team.name }}</span>
            </button>
          </li>
        }
      </ul>
    </section>
  `,
  styles: [`
    .team-selector {
      background: #fff;
      border-radius: 1rem;
      padding: 1rem 1.25rem;
      box-shadow: 0 1px 3px rgba(31, 26, 29, 0.08);
      display: grid;
      gap: 0.75rem;
    }
    .ts-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.75rem;
      flex-wrap: wrap;
    }
    .ts-title {
      margin: 0;
      font-size: 1rem;
      font-weight: 600;
    }
    .ts-actions {
      display: flex;
      gap: 0.5rem;
      flex-wrap: wrap;
    }
    .ts-action {
      border: 1px solid var(--tui-border-normal, rgba(0, 0, 0, 0.12));
      background: #fff;
      border-radius: 999px;
      padding: 0.3rem 0.8rem;
      font-size: 0.85rem;
      cursor: pointer;
      color: inherit;
    }
    .ts-action.active {
      background: var(--tui-background-accent-1, #d4294f);
      border-color: transparent;
      color: #fff;
    }
    .ts-mine.active {
      background: #f5a623;
      color: #3d2c00;
    }
    .ts-chips {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      max-height: 11rem;
      overflow-y: auto;
    }
    .ts-chip {
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      border-radius: 999px;
      padding: 0.3rem 0.75rem;
      font-size: 0.85rem;
      cursor: pointer;
      border: 1.5px solid var(--tui-border-normal, rgba(0, 0, 0, 0.12));
      background: #fff;
      color: var(--tui-text-secondary, rgba(0, 0, 0, 0.6));
      transition: background 0.15s, border-color 0.15s, color 0.15s;
    }
    .ts-chip .ts-dot {
      width: 0.6rem;
      height: 0.6rem;
      border-radius: 50%;
      background: var(--team-color);
    }
    .ts-chip.selected {
      background: var(--team-color-soft);
      border-color: var(--team-color);
      color: var(--team-color-on-soft);
      font-weight: 600;
    }
    @media (max-width: 640px) {
      .team-selector { padding: 0.75rem 0.9rem; }
      .ts-chips { max-height: 8rem; }
    }
  `],
})
export class MissionTeamSelectorComponent {
  readonly teams = input.required<VolunteerTeam[]>();
  /** Équipes dont la personne est membre ou coordinatrice. */
  readonly myTeamIds = input<readonly number[]>([]);
  /** null = toutes les équipes sont affichées. */
  readonly selectedTeamIds = input<readonly number[] | null>(null);
  readonly selectionChange = output<readonly number[] | null>();

  readonly colorOf = teamColor;

  readonly sortedTeams = computed(() =>
    [...this.teams()].sort((a, b) => a.name.localeCompare(b.name, 'fr')),
  );

  readonly myTeams = computed(() => {
    const mine = new Set(this.myTeamIds());
    return this.sortedTeams().filter((team) => mine.has(team.id));
  });

  readonly isMineSelected = computed(() => {
    const selected = this.selectedTeamIds();
    const mine = this.myTeams();
    return (
      selected !== null &&
      mine.length > 0 &&
      selected.length === mine.length &&
      mine.every((team) => selected.includes(team.id))
    );
  });

  isSelected(teamId: number): boolean {
    const selected = this.selectedTeamIds();
    return selected === null || selected.includes(teamId);
  }

  toggle(teamId: number): void {
    const current = this.selectedTeamIds();
    const all = this.teams().map((team) => team.id);
    const base = current === null ? all : [...current];
    const next = base.includes(teamId)
      ? base.filter((id) => id !== teamId)
      : [...base, teamId];
    this.selectionChange.emit(next.length === all.length ? null : next);
  }

  selectAll(): void {
    this.selectionChange.emit(null);
  }

  selectMine(): void {
    this.selectionChange.emit(this.myTeams().map((team) => team.id));
  }
}
