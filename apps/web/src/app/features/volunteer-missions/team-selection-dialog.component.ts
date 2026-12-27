import { Component, computed, signal } from '@angular/core';
import { type TuiDialogContext } from '@taiga-ui/core';
import { injectContext } from '@taiga-ui/polymorpheus';
import { VolunteerTeam } from '../../models/models';
import { teamColor, teamTypeColor } from './team-colors';

export interface TeamSelectionDialogData {
  readonly teams: readonly VolunteerTeam[];
  /** null = toutes les équipes. */
  readonly selected: readonly number[] | null;
  readonly myTeamIds: readonly number[];
}

/**
 * Pop-up de sélection des équipes (ouverte depuis la carte « Équipes ») :
 * recherche, tout cocher / tout décocher, raccourci « Mes équipes ».
 * Résultat : la liste des ids cochés, ou null quand tout est coché.
 */
@Component({
  selector: 'app-team-selection-dialog',
  standalone: true,
  template: `
    <div class="dlg">
      <h2 class="dlg-title">Choisir les équipes affichées</h2>
      <input
        class="search"
        type="search"
        placeholder="Rechercher une équipe…"
        [value]="query()"
        (input)="query.set($any($event.target).value)"
        aria-label="Rechercher une équipe"
      />
      <div class="dlg-actions">
        <button type="button" class="link" (click)="checkAll(true)">Tout cocher</button>
        <button type="button" class="link" (click)="checkAll(false)">Tout décocher</button>
        @if (myTeamsPresent()) {
          <button type="button" class="link star" (click)="checkMine()">★ Mes équipes</button>
        }
        <span class="count">{{ working().size }}/{{ data.teams.length }}</span>
      </div>
      <ul class="list">
        @for (group of filteredGroups(); track group.key) {
          <li class="group">
            <label class="row group-head">
              <input
                type="checkbox"
                [checked]="groupCheckedCount(group.teams) === group.teams.length"
                [indeterminate]="groupCheckedCount(group.teams) > 0 && groupCheckedCount(group.teams) < group.teams.length"
                (change)="toggleGroup(group.teams)"
                [attr.aria-label]="'Cocher toute la commission ' + group.label"
              />
              <span class="dot" [style.background]="typeColorOf(group.typeId).base" aria-hidden="true"></span>
              <span class="group-name">{{ group.label }}</span>
              <span class="group-count">{{ groupCheckedCount(group.teams) }}/{{ group.teams.length }}</span>
            </label>
            <ul class="group-teams">
              @for (team of group.teams; track team.id) {
                <li>
                  <label class="row">
                    <input
                      type="checkbox"
                      [checked]="working().has(team.id)"
                      (change)="toggle(team.id)"
                    />
                    <span class="dot" [style.background]="colorOf(team.id).base" aria-hidden="true"></span>
                    <span class="name">{{ team.name }}</span>
                    <span class="code">{{ team.code }}</span>
                  </label>
                </li>
              }
            </ul>
          </li>
        } @empty {
          <li class="empty">Aucune équipe ne correspond à la recherche.</li>
        }
      </ul>
      <footer class="dlg-foot">
        <button type="button" class="btn ghost" (click)="cancel()">Annuler</button>
        <button type="button" class="btn primary" (click)="validate()">Valider</button>
      </footer>
    </div>
  `,
  styles: [`
    /* Largeur contenue dans la modale : rien ne déborde, mobile compris. */
    .dlg { display: grid; gap: 0.75rem; padding: 0.25rem; inline-size: 100%; min-inline-size: 0; max-inline-size: 26rem; box-sizing: border-box; }
    .dlg-title { margin: 0; font-size: 1.05rem; font-weight: 700; }
    .search {
      width: 100%;
      box-sizing: border-box;
      border: 1px solid var(--tui-border-normal, rgba(0,0,0,0.14));
      border-radius: 0.6rem;
      padding: 0.5rem 0.75rem;
      font-size: 0.95rem;
      background: var(--tui-background-base, #fff);
      color: var(--tui-text-primary, inherit);
    }
    .dlg-actions { display: flex; align-items: center; gap: 0.9rem; }
    .link {
      border: 0;
      background: none;
      padding: 0;
      color: var(--tui-background-accent-1, #d4294f);
      font-size: 0.85rem;
      font-weight: 600;
      cursor: pointer;
    }
    .link.star { color: var(--appearance-orange, #b27a00); }
    .count { margin-left: auto; font-size: 0.85rem; color: var(--tui-text-secondary, rgba(0,0,0,0.55)); }
    .list {
      list-style: none;
      margin: 0;
      padding: 0;
      max-height: 50vh;
      overflow-y: auto;
      display: grid;
      /* la piste implicite auto prendrait la largeur du contenu le plus large :
         minmax(0, 1fr) contraint les lignes à la largeur de la modale */
      grid-template-columns: minmax(0, 1fr);
      gap: 0.35rem;
    }
    .group { min-inline-size: 0; }
    .group-teams {
      list-style: none;
      margin: 0;
      padding: 0 0 0 0.25rem;
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 0.15rem;
    }
    .group-head { font-weight: 700; }
    .group-name {
      min-inline-size: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: 0.85rem;
    }
    .group-count { margin-left: auto; flex: none; font-size: 0.75rem; font-weight: 600; color: var(--tui-text-tertiary, rgba(0,0,0,0.45)); }
    .row {
      display: flex;
      align-items: center;
      gap: 0.55rem;
      padding: 0.4rem 0.4rem;
      border-radius: 0.5rem;
      cursor: pointer;
      min-inline-size: 0;
    }
    .row:hover { background: var(--tui-background-neutral-1, rgba(0,0,0,0.04)); }
    .dot { width: 0.65rem; height: 0.65rem; border-radius: 50%; flex: none; }
    .name { font-size: 0.9rem; min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .code { margin-left: auto; flex: none; font-size: 0.75rem; color: var(--tui-text-tertiary, rgba(0,0,0,0.45)); }
    .empty { padding: 1rem; text-align: center; color: var(--tui-text-tertiary, rgba(0,0,0,0.45)); }
    .dlg-foot { display: flex; justify-content: flex-end; gap: 0.5rem; }
    .btn {
      border-radius: 0.6rem;
      padding: 0.45rem 1rem;
      font-size: 0.9rem;
      font-weight: 600;
      cursor: pointer;
    }
    .btn.primary {
      border: 0;
      background: var(--tui-background-accent-1, #d4294f);
      color: #fff;
    }
    .btn.ghost {
      background: var(--tui-background-base, #fff);
      border: 1px solid var(--tui-border-normal, rgba(0,0,0,0.14));
      color: inherit;
    }
  `],
})
export class TeamSelectionDialogComponent {
  readonly context = injectContext<TuiDialogContext<readonly number[] | null | undefined, TeamSelectionDialogData>>();

  readonly query = signal('');
  readonly working = signal<Set<number>>(new Set());
  readonly colorOf = teamColor;
  readonly typeColorOf = teamTypeColor;

  constructor() {
    const selected = this.data.selected;
    this.working.set(new Set(selected === null ? this.data.teams.map((team) => team.id) : selected));
  }

  get data(): TeamSelectionDialogData {
    return this.context.data;
  }

  readonly myTeamsPresent = computed(() =>
    this.data.teams.some((team) => this.data.myTeamIds.includes(team.id)),
  );

  readonly filteredTeams = computed(() => {
    const q = this.query().trim().toLowerCase();
    const sorted = [...this.data.teams].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
    if (!q) return sorted;
    return sorted.filter(
      (team) =>
        team.name.toLowerCase().includes(q) || (team.code ?? '').toLowerCase().includes(q),
    );
  });

  /** Équipes groupées par commission (type), triées comme sur la page. */
  readonly filteredGroups = computed(() => {
    const groups = new Map<string, { key: string; label: string; sort: number; typeId: number | null; teams: VolunteerTeam[] }>();
    for (const team of this.filteredTeams()) {
      const key = team.commission ? String(team.commission.id) : 'sans-commission';
      let group = groups.get(key);
      if (!group) {
        group = {
          key,
          label: team.commission?.name ?? 'Sans commission',
          sort: team.commission?.id ?? Number.MAX_SAFE_INTEGER,
          typeId: team.commission?.id ?? null,
          teams: [],
        };
        groups.set(key, group);
      }
      group.teams.push(team);
    }
    return [...groups.values()].sort(
      (a, b) => a.sort - b.sort || a.label.localeCompare(b.label, 'fr'),
    );
  });

  groupCheckedCount(teams: readonly VolunteerTeam[]): number {
    const selected = this.working();
    return teams.reduce((count, team) => count + (selected.has(team.id) ? 1 : 0), 0);
  }

  /** Coche la commission entière, ou la décoche si elle l'est déjà. */
  toggleGroup(teams: readonly VolunteerTeam[]): void {
    const allChecked = this.groupCheckedCount(teams) === teams.length;
    this.working.update((set) => {
      const next = new Set(set);
      for (const team of teams) {
        if (allChecked) next.delete(team.id);
        else next.add(team.id);
      }
      return next;
    });
  }

  toggle(teamId: number): void {
    this.working.update((set) => {
      const next = new Set(set);
      if (next.has(teamId)) next.delete(teamId);
      else next.add(teamId);
      return next;
    });
  }

  checkAll(checked: boolean): void {
    this.working.set(checked ? new Set(this.data.teams.map((team) => team.id)) : new Set());
  }

  checkMine(): void {
    const mine = new Set(this.data.myTeamIds);
    this.working.set(new Set(this.data.teams.filter((team) => mine.has(team.id)).map((t) => t.id)));
  }

  validate(): void {
    const all = this.data.teams.length;
    const selected = this.working();
    this.context.completeWith(selected.size === all ? null : [...selected]);
  }

  cancel(): void {
    this.context.completeWith(undefined);
  }
}
