import { Component, computed, inject, input, output } from '@angular/core';
import { TuiDialogService } from '@taiga-ui/core';
import { TuiItemsWithMore } from '@taiga-ui/kit';
import { PolymorpheusComponent } from '@taiga-ui/polymorpheus';
import { VolunteerTeam } from '../../models/models';
import { teamColor } from './team-colors';
import { TeamSelectionDialogComponent } from './team-selection-dialog.component';

/**
 * Sélecteur d'équipes : carte d'UNE ligne en haut de la page Missions bénévoles.
 * Résumé des équipes choisies : toutes les chips sont passées au composant Taiga
 * ItemsWithMore, qui garde ce qui tient sur la ligne et replie le reste derrière
 * « +N autres ». Raccourci « ★ Mes équipes », « Tout effacer » (tout décocher),
 * et la pop-up « + Modifier » (recherche, tout cocher/décocher) pour la liste complète.
 * Choix persisté par personne (géré par la page).
 */
@Component({
  selector: 'app-mission-team-selector',
  standalone: true,
  imports: [TuiItemsWithMore],
  template: `
    <section class="team-selector" aria-label="Choisir les équipes affichées">
      <span class="ts-label">Équipes</span>

      @if (myTeams().length) {
        <button
          type="button"
          class="ts-mine"
          [class.active]="isMineSelected()"
          (click)="selectMine()"
        >
          ★ Mes équipes ({{ myTeams().length }})
        </button>
      }

      <div class="ts-summary">
        @if (selectedTeamIds() === null) {
          <span class="ts-all">Toutes les équipes ({{ teams().length }})</span>
        } @else if (selectedTeamIds()!.length === 0) {
          <span class="ts-none">Aucune équipe</span>
        } @else {
          <tui-items-with-more class="ts-iwm" [linesLimit]="1">
            @for (team of selectedTeams(); track team.id) {
              <ng-container *tuiItem>
                <span
                  class="ts-chip"
                  [style.--team-color]="colorOf(team.id).base"
                  [style.--team-color-soft]="colorOf(team.id).soft"
                  [style.--team-color-on-soft]="colorOf(team.id).onSoft"
                >
                  <span class="ts-dot" aria-hidden="true"></span>
                  <span class="ts-name">{{ team.name }}</span>
                  <button
                    type="button"
                    class="ts-remove"
                    (click)="remove(team.id)"
                    [attr.aria-label]="'Retirer ' + team.name"
                  >×</button>
                </span>
              </ng-container>
            }
            <ng-template tuiMore let-n>
              <span class="ts-more">+{{ n }} autre{{ n > 1 ? 's' : '' }}</span>
            </ng-template>
          </tui-items-with-more>
        }
      </div>

      <button type="button" class="ts-add" (click)="openDialog()">+ Modifier ▾</button>

      <span class="ts-right">
        @if (selectedTeamIds() !== null && selectedTeamIds()!.length > 0) {
          <button type="button" class="ts-clear" (click)="clearAll()">Tout effacer</button>
        }
        <span class="ts-memo">mémorisé</span>
      </span>
    </section>
  `,
  styles: [`
    .team-selector {
      background: #fff;
      border: 1px solid #f0e6ee;
      border-radius: 0.9rem;
      padding: 0.55rem 0.9rem;
      box-shadow: 0 1px 3px rgba(31, 26, 29, 0.08);
      display: flex;
      align-items: center;
      gap: 0.6rem;
      flex-wrap: nowrap;
      min-width: 0;
    }
    .ts-label {
      font-size: 0.72rem;
      font-weight: 700;
      color: var(--tui-text-tertiary, #9a8fa0);
      text-transform: uppercase;
      letter-spacing: 0.05em;
      flex: none;
    }
    .ts-mine {
      border: 0;
      border-radius: 999px;
      padding: 0.28rem 0.8rem;
      font-size: 0.82rem;
      font-weight: 700;
      cursor: pointer;
      background: var(--tui-background-neutral-1, rgba(0,0,0,0.05));
      color: inherit;
      flex: none;
      white-space: nowrap;
    }
    .ts-mine.active { background: #f5a623; color: #3d2c00; }
    .ts-summary {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      min-width: 0;
      overflow: hidden;
      flex: 1 1 auto;
    }
    .ts-iwm { display: block; width: 100%; min-width: 0; }
    .ts-iwm::part(content) { gap: 0.4rem; }
    .ts-all { font-size: 0.85rem; font-weight: 600; white-space: nowrap; }
    .ts-none { font-size: 0.85rem; color: var(--tui-text-tertiary, rgba(0,0,0,0.45)); font-style: italic; white-space: nowrap; }
    .ts-chip {
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
      border: 1.5px solid var(--team-color);
      background: var(--team-color-soft);
      color: var(--team-color-on-soft);
      border-radius: 999px;
      padding: 0.14rem 0.5rem 0.14rem 0.6rem;
      font-size: 0.8rem;
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
    }
    .ts-chip .ts-name { max-width: 12rem; overflow: hidden; text-overflow: ellipsis; }
    .ts-dot { width: 0.55rem; height: 0.55rem; border-radius: 50%; background: var(--team-color); flex: none; }
    .ts-remove {
      border: 0;
      background: none;
      padding: 0 0.1rem;
      font-size: 1rem;
      line-height: 1;
      cursor: pointer;
      color: inherit;
      opacity: 0.65;
    }
    .ts-remove:hover { opacity: 1; }
    .ts-more { font-size: 0.8rem; font-weight: 700; color: var(--tui-text-secondary, rgba(0,0,0,0.6)); white-space: nowrap; }
    .ts-add {
      border: 1.5px dashed var(--tui-border-normal, #c9becb);
      color: var(--tui-text-secondary, #7a7280);
      border-radius: 999px;
      padding: 0.2rem 0.7rem;
      font-size: 0.8rem;
      font-weight: 700;
      background: #fff;
      cursor: pointer;
      flex: none;
      white-space: nowrap;
    }
    .ts-right {
      margin-left: auto;
      display: flex;
      align-items: center;
      gap: 0.5rem;
      font-size: 0.75rem;
      color: var(--tui-text-tertiary, #9a8fa0);
      flex: none;
      white-space: nowrap;
    }
    .ts-clear {
      border: 0;
      background: none;
      padding: 0;
      font-size: 0.75rem;
      color: var(--tui-background-accent-1, #d4294f);
      border-bottom: 1px solid #e8b3c0;
      cursor: pointer;
    }
    @media (max-width: 640px) {
      .team-selector { flex-wrap: wrap; row-gap: 0.35rem; }
      .ts-right .ts-memo { display: none; }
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

  private readonly dialogs = inject(TuiDialogService);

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

  /** Toutes les équipes sélectionnées ; ItemsWithMore replie le surplus en « +N autres ». */
  readonly selectedTeams = computed(() => {
    const selected = this.selectedTeamIds();
    if (!selected?.length) return [];
    const byId = new Map(this.teams().map((team) => [team.id, team]));
    return selected
      .map((id) => byId.get(id))
      .filter((team): team is VolunteerTeam => !!team);
  });

  remove(teamId: number): void {
    const current = this.selectedTeamIds();
    if (current === null) {
      // Depuis « Toutes » : retirer une équipe = tout sauf elle.
      this.selectionChange.emit(this.teams().map((team) => team.id).filter((id) => id !== teamId));
      return;
    }
    this.selectionChange.emit(current.filter((id) => id !== teamId));
  }

  clearAll(): void {
    this.selectionChange.emit([]);
  }

  selectMine(): void {
    this.selectionChange.emit(this.myTeams().map((team) => team.id));
  }

  openDialog(): void {
    this.dialogs
      .open<readonly number[] | null | undefined>(
        new PolymorpheusComponent(TeamSelectionDialogComponent),
        {
          label: 'Choisir les équipes affichées',
          size: 'm',
          data: {
            teams: this.teams(),
            selected: this.selectedTeamIds(),
            myTeamIds: this.myTeamIds(),
          },
        },
      )
      .subscribe((result) => {
        if (result !== undefined) this.selectionChange.emit(result);
      });
  }
}
