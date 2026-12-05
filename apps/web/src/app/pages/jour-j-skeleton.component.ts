import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TuiSkeleton } from '@taiga-ui/kit';

export type JourJSkeletonShape =
  | 'overview'
  | 'timeline'
  | 'counters'
  | 'urgent'
  | 'teams'
  | 'places'
  | 'missions'
  | 'who'
  | 'alerts';

/**
 * Squelettes du Jour J, un par vue : la forme reprend ce qui sera affiché
 * (compteurs, liste à traiter, cartes d'équipes, lignes de la chronologie…),
 * pas un bloc générique.
 */
@Component({
  selector: 'app-jour-j-skeleton',
  standalone: true,
  imports: [TuiSkeleton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="sk" role="status" aria-live="polite" aria-label="Chargement en cours…">
      <span class="visually-hidden">Chargement en cours…</span>
      <div class="sk-body" aria-hidden="true">
        @switch (shape()) {
          @case ('overview') {
            <div class="kpis">
              @for (i of four; track i) {
                <div class="box">
                  <div [tuiSkeleton]="'Sans effectif'">Sans effectif</div>
                  <div class="big" [tuiSkeleton]="'12 / 40'">12 / 40</div>
                  <div [tuiSkeleton]="'sur 9 missions'">sur 9 missions</div>
                </div>
              }
            </div>
            <div class="grid2">
              <div class="box">
                <div class="head" [tuiSkeleton]="'À traiter maintenant'">À traiter maintenant</div>
                @for (i of three; track i) {
                  <div class="item">
                    <div class="grow">
                      <div [tuiSkeleton]="'Accueil des familles, Hall principal'">Accueil des familles, Hall principal</div>
                      <div [tuiSkeleton]="'10:00 à 12:00, affectés 0 / 5'">10:00 à 12:00, affectés 0 / 5</div>
                    </div>
                    <div class="btn" [tuiSkeleton]="'Démarrer'">Démarrer</div>
                  </div>
                }
              </div>
              <div class="box">
                <div class="head" [tuiSkeleton]="'Équipes'">Équipes</div>
                @for (i of three; track i) {
                  <div class="item">
                    <div class="grow">
                      <div [tuiSkeleton]="'Restauration, RES'">Restauration, RES</div>
                      <div class="bar" [tuiSkeleton]="'barre de remplissage'">barre de remplissage</div>
                    </div>
                  </div>
                }
              </div>
            </div>
          }
          @case ('timeline') {
            <div class="hours">
              @for (i of six; track i) {
                <div [tuiSkeleton]="'10h'">10h</div>
              }
            </div>
            @for (i of four; track i) {
              <div class="lane">
                <div class="place" [tuiSkeleton]="'Hall principal'">Hall principal</div>
                <div class="blocks">
                  <div class="blk" [style.flex]="1 + (i % 2)" [tuiSkeleton]="'Installation équipes'">Installation équipes</div>
                  <div class="blk" [style.flex]="2" [tuiSkeleton]="'Accueil familles'">Accueil familles</div>
                  <div class="blk" [style.flex]="1 + ((i + 1) % 2)" [tuiSkeleton]="'Repas'">Repas</div>
                </div>
              </div>
            }
          }
          @case ('counters') {
            <div class="counters">
              @for (i of nine; track i) {
                <div class="box">
                  <div class="big" [tuiSkeleton]="'128'">128</div>
                  <div [tuiSkeleton]="'Terminés'">Terminés</div>
                </div>
              }
            </div>
          }
          @case ('urgent') {
            @for (i of three; track i) {
              <div class="item">
                <div class="grow">
                  <div [tuiSkeleton]="'Accueil des familles, Hall principal'">Accueil des familles, Hall principal</div>
                  <div [tuiSkeleton]="'10:00 à 12:00, affectés 0 / 5'">10:00 à 12:00, affectés 0 / 5</div>
                </div>
                <div class="btn" [tuiSkeleton]="'Démarrer'">Démarrer</div>
              </div>
            }
          }
          @case ('teams') {
            <div class="cards">
              @for (i of four; track i) {
                <div class="box">
                  <div class="head" [tuiSkeleton]="'Restauration, RES'">Restauration, RES</div>
                  <div class="bar" [tuiSkeleton]="'barre de remplissage'">barre de remplissage</div>
                  <div class="tags">
                    <div [tuiSkeleton]="'4 missions'">4 missions</div>
                    <div [tuiSkeleton]="'2 confirmés'">2 confirmés</div>
                    <div [tuiSkeleton]="'3 provisoires'">3 provisoires</div>
                  </div>
                </div>
              }
            </div>
          }
          @case ('places') {
            @for (i of four; track i) {
              <div class="row5">
                <div [tuiSkeleton]="'Hall principal (exemple)'">Hall principal (exemple)</div>
                <div [tuiSkeleton]="'En cours 2'">En cours 2</div>
                <div [tuiSkeleton]="'À venir 3'">À venir 3</div>
                <div [tuiSkeleton]="'Affectés 12'">Affectés 12</div>
                <div [tuiSkeleton]="'1 alerte'">1 alerte</div>
              </div>
            }
          }
          @case ('missions') {
            <div class="head" [tuiSkeleton]="'Missions obligatoires, en cours / à faire'">Missions obligatoires, en cours / à faire</div>
            @for (i of four; track i) {
              <div class="item">
                <div class="grow">
                  <div [tuiSkeleton]="'Accueil des familles'">Accueil des familles</div>
                  <div [tuiSkeleton]="'Équipe Accueil, Hall principal'">Équipe Accueil, Hall principal</div>
                </div>
                <div class="btn" [tuiSkeleton]="'2 shifts'">2 shifts</div>
              </div>
            }
          }
          @case ('who') {
            @for (i of five; track i) {
              <div class="item">
                <div class="grow">
                  <div [tuiSkeleton]="'Martin Alix'">Martin Alix</div>
                  <div [tuiSkeleton]="'Accueil des familles, Accueil, 10:00 à 12:00 Hall principal'">Accueil des familles, Accueil, 10:00 à 12:00 Hall principal</div>
                </div>
                <div class="btn" [tuiSkeleton]="'En cours'">En cours</div>
                <div class="btn" [tuiSkeleton]="'Confirmée'">Confirmée</div>
              </div>
            }
          }
          @case ('alerts') {
            @for (i of five; track i) {
              <div class="item">
                <div class="btn" [tuiSkeleton]="'Urgent'">Urgent</div>
                <div class="grow" [tuiSkeleton]="'5 créneau(x) sous-doté(s) à traiter'">5 créneau(x) sous-doté(s) à traiter</div>
              </div>
            }
          }
        }
      </div>
    </div>
  `,
  styles: [
    `
      :host { display: block; }
      .sk, .sk-body { display: grid; gap: 1rem; min-inline-size: 0; }
      .visually-hidden {
        position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden;
        clip-path: inset(50%); white-space: nowrap;
      }
      .box { display: grid; gap: 0.5rem; padding: 0.75rem 1rem; border: 1px solid var(--tui-border-normal, rgba(0,0,0,.1)); border-radius: 0.75rem; }
      .big { font-size: 1.5rem; inline-size: fit-content; }
      .head { inline-size: fit-content; font-weight: 600; }
      .kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0.75rem; }
      .counters { display: grid; grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr)); gap: 0.75rem; }
      .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr)); gap: 0.75rem; }
      .grid2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.75rem; }
      .item { display: flex; align-items: center; gap: 0.75rem; padding-block: 0.4rem; border-block-end: 1px solid var(--tui-border-normal, rgba(0,0,0,.1)); }
      .grow { flex: 1; display: grid; gap: 0.25rem; min-inline-size: 0; }
      .grow > div { inline-size: fit-content; max-inline-size: 100%; overflow: hidden; white-space: nowrap; }
      .btn { flex: none; }
      .bar { block-size: 0.6rem; overflow: hidden; color: transparent; }
      .tags { display: flex; flex-wrap: wrap; gap: 0.5rem; }
      .hours { display: flex; justify-content: space-between; margin-inline-start: 9rem; }
      .lane { display: flex; align-items: center; gap: 0.5rem; padding-block: 0.3rem; border-block-start: 1px solid var(--tui-border-normal, rgba(0,0,0,.1)); }
      .place { flex: 0 0 8.5rem; overflow: hidden; white-space: nowrap; }
      .blocks { flex: 1; display: flex; gap: 0.5rem; }
      .blk { min-inline-size: 0; padding-block: 0.5rem; overflow: hidden; white-space: nowrap; }
      .row5 { display: grid; grid-template-columns: 2fr 1fr 1fr 1fr 1fr; gap: 1rem; padding-block: 0.4rem; border-block-end: 1px solid var(--tui-border-normal, rgba(0,0,0,.1)); }
      @media (max-width: 640px) {
        .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        .grid2 { grid-template-columns: 1fr; }
        .hours { margin-inline-start: 0; }
        .lane { flex-direction: column; align-items: stretch; }
        .place { flex: none; }
        .row5 { grid-template-columns: 2fr 1fr; }
        .row5 > div:nth-child(n + 3) { display: none; }
      }
    `,
  ],
})
export class JourJSkeletonComponent {
  readonly shape = input.required<JourJSkeletonShape>();
  protected readonly three = [0, 1, 2];
  protected readonly four = [0, 1, 2, 3];
  protected readonly five = [0, 1, 2, 3, 4];
  protected readonly six = [0, 1, 2, 3, 4, 5];
  protected readonly nine = [0, 1, 2, 3, 4, 5, 6, 7, 8];
}
