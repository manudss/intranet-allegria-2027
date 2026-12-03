import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { SHARED_IMPORTS } from '../../shared/shared-imports';
import { AuthService } from '../../core/auth.service';
import { FamilyRegistrationsApiService } from '../../services/api.services';
import type { RegistrationAuditEntry, RegistrationDetail, RegistrationStaffRow } from '../../models/models';
import { FamilyAdministrativeDetail } from './administrative-detail';
import { StaffFamilyDocuments } from './staff-documents';
import { DECISIONS, actionLabel, decisionsFor, displayName, initials, stateLabel, stateTone } from './registrations-logic';

/**
 * Fiche d'un dossier, commune aux trois vues : identité, pièces, historique, notes, assignation et décision.
 * Aucune donnée de santé : le dossier sanitaire reste dans son propre module.
 */
@Component({
  selector: 'app-registration-dossier',
  imports: [...SHARED_IMPORTS, DatePipe, RouterLink, FamilyAdministrativeDetail, StaffFamilyDocuments],
  template: `
    <section class="dossier" aria-label="Dossier sélectionné">
      <header>
        <div>
          <h2>{{ row().firstName }} {{ row().lastName }}</h2>
          <span class="tone" [attr.data-tone]="tone()">{{ label() }}</span>
          <p class="muted">{{ row().contactName }} · {{ row().email }} · {{ row().dioceseLabel }}</p>
        </div>
        <ng-content select="[nav]" />
      </header>
      @if (row().openedBy) {
        <p class="presence" role="status">● {{ name(row().openedBy) }} consulte ce dossier en ce moment.</p>
      }
      <div class="assign">
        <label for="assignee-select">Assigné à</label>
        <select id="assignee-select" [value]="row().assignee ?? ''" (change)="assign.emit({ row: row(), assignee: $any($event.target).value || null })">
          <option value="">Non assigné</option>
          @for (m of staff(); track m) {
            <option [value]="m" [selected]="m.toLowerCase() === (row().assignee ?? '').toLowerCase()">{{ name(m) }}{{ m.toLowerCase() === me().toLowerCase() ? ' (moi)' : '' }}</option>
          }
        </select>
        @if (row().assignee?.toLowerCase() !== me().toLowerCase()) {
          <button tuiButton size="s" appearance="secondary" type="button" (click)="assign.emit({ row: row(), assignee: me() })">M'assigner</button>
        }
      </div>
      <nav class="tabs" aria-label="Sections du dossier">
        @for (t of tabs; track t.id) {
          <button type="button" [attr.aria-current]="tab() === t.id ? 'page' : null" [class.on]="tab() === t.id" (click)="tab.set(t.id)">{{ t.label }}@if (t.id === 'historique' && history().length) { ({{ history().length }}) }</button>
        }
      </nav>
      @if (error()) {
        <p role="alert">{{ error() }}</p>
      }
      @switch (tab()) {
        @case ('dossier') {
          @if (detail(); as d) {
            <app-family-administrative-detail
              [youth]="d.youth"
              [contact]="d.youth.contactAtSubmission || d.contact"
              [email]="d.email"
              [contactNotice]="d.youth.contactAtSubmission ? 'Contacts figés lors du dernier envoi. Le contact courant du foyer peut avoir changé.' : 'Contacts actuels du foyer, aucun instantané disponible.'"
            />
            @if (d.youth.participantId) {
              <p><a [routerLink]="['/participants']" [queryParams]="{ participant: d.youth.participantId }">Ouvrir la fiche Participant</a></p>
              @if (auth.hasRole('HEALTH')) {
                <p><a [routerLink]="['/dossiers-sanitaires']" [queryParams]="{ participant: d.youth.participantId }">Ouvrir le dossier sanitaire transmis</a></p>
              }
            }
          } @else {
            <p class="muted">Chargement du dossier…</p>
          }
        }
        @case ('pieces') {
          <app-staff-family-documents [family]="row().familyId" [youth]="row().youthId" />
        }
        @case ('historique') {
          <form class="note" (submit)="$event.preventDefault(); addNote()">
            <label for="note-text">Ajouter une note interne (jamais visible par la famille, sans information médicale)</label>
            <textarea id="note-text" rows="2" maxlength="500" [value]="note()" (input)="note.set($any($event.target).value)"></textarea>
            <button tuiButton size="s" type="submit" [disabled]="!note().trim()">Ajouter la note</button>
          </form>
          <ol class="log">
            @for (e of history(); track e.id) {
              <li>
                <span class="avatar" aria-hidden="true">{{ ini(e.actor) }}</span>
                <div>
                  <strong>{{ actionText(e.action) }}</strong>
                  @if (e.fromState || e.toState) {
                    <span class="muted"> · {{ stateText(e.fromState) }} → {{ stateText(e.toState) }}</span>
                  }
                  @if (e.detail) {
                    <p>{{ e.detail }}</p>
                  }
                  <p class="muted">{{ name(e.actor) }} · {{ e.at | date: 'dd/MM/yyyy HH:mm' : 'Europe/Paris' }}</p>
                </div>
              </li>
            } @empty {
              <li class="muted">Aucune action enregistrée.</li>
            }
          </ol>
        }
      }
      @if (decisions().length) {
        <section class="decision" aria-label="Décision">
          <h3>Décision</h3>
          <label for="decision-reason">Motif ou précision administrative (obligatoire pour une correction, sans diagnostic ni détail médical)</label>
          <textarea id="decision-reason" rows="3" maxlength="500" [value]="reason()" (input)="reason.set($any($event.target).value)"></textarea>
          <div class="buttons">
            @for (d of decisions(); track d) {
              <button tuiButton type="button" size="s" [appearance]="d === 'VALIDATED' ? 'primary' : 'secondary'" [disabled]="busy() || (needsReason(d) && !reason().trim())" (click)="decide.emit({ row: row(), state: d, reason: reason().trim() })">
                {{ decisionLabel(d) }}@if (shortcut(d)) { ({{ shortcut(d) }}) }
              </button>
            }
          </div>
        </section>
      } @else {
        <p class="muted">Ce dossier est encore un brouillon : il appartient à la famille tant qu'il n'est pas envoyé.</p>
      }
    </section>
  `,
  styles: [
    `
      :host { display: block; }
      .dossier { display: grid; gap: 0.75rem; }
      header { display: flex; justify-content: space-between; gap: 1rem; flex-wrap: wrap; }
      h2 { margin: 0 0.5rem 0 0; display: inline; }
      h3 { margin: 0.5rem 0; }
      .muted { color: var(--allegria-muted, #6b6272); font-size: 0.85rem; margin: 0.2rem 0; }
      .tone { padding: 2px 10px; border-radius: 99px; font-size: 0.8rem; font-weight: 600; background: var(--tui-background-neutral-1, #e6e1e8); }
      .tone[data-tone='warn'] { background: #ffe7b3; color: #3d2a00; }
      .tone[data-tone='danger'] { background: #ffc9d3; color: #5c0018; }
      .tone[data-tone='ok'] { background: #cdeedd; color: #0b3d25; }
      .tone[data-tone='info'] { background: #b8dcff; color: #0a2e57; }
      .presence { margin: 0; padding: 0.4rem 0.7rem; border-radius: 8px; background: #fff1cf; color: #5c3b00; font-size: 0.9rem; }
      .assign { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; }
      select, textarea { font: inherit; padding: 0.4rem 0.6rem; border: 1px solid var(--tui-border-normal, #ccc); border-radius: 8px; background: var(--tui-background-base, #fff); color: inherit; }
      textarea { width: 100%; box-sizing: border-box; }
      .tabs { display: flex; gap: 0.25rem; border-bottom: 1px solid var(--tui-border-normal, #ddd); }
      .tabs button { border: 0; background: none; padding: 0.5rem 0.9rem; font: inherit; font-weight: 600; cursor: pointer; color: inherit; border-bottom: 3px solid transparent; }
      .tabs button.on { border-bottom-color: var(--allegria-primary, #d4294f); color: var(--allegria-primary, #b01c40); }
      .note { display: grid; gap: 0.4rem; margin-bottom: 0.75rem; }
      .log { list-style: none; padding: 0; margin: 0; display: grid; gap: 0.6rem; }
      .log li { display: flex; gap: 0.6rem; }
      .log p { margin: 0.15rem 0; }
      .avatar { flex: none; width: 28px; height: 28px; border-radius: 50%; background: #7a5af8; color: #fff; display: inline-flex; align-items: center; justify-content: center; font-size: 0.7rem; font-weight: 700; }
      .decision { padding: 0.9rem; border: 1px solid var(--tui-border-normal, #ddd); border-radius: 12px; display: grid; gap: 0.5rem; }
      .buttons { display: flex; flex-wrap: wrap; gap: 0.5rem; }
      a { color: #8f1838; text-decoration: underline; text-underline-offset: 0.15em; }
    `,
  ],
})
export class RegistrationDossier {
  protected readonly api = inject(FamilyRegistrationsApiService);
  protected readonly auth = inject(AuthService);
  readonly row = input.required<RegistrationStaffRow>();
  readonly staff = input<string[]>([]);
  readonly me = input('');
  readonly busy = input(false);
  /** Affiche les raccourcis clavier V, C, R (file de traitement). */
  readonly shortcuts = input(false);
  readonly decide = output<{ row: RegistrationStaffRow; state: string; reason: string }>();
  readonly assign = output<{ row: RegistrationStaffRow; assignee: string | null }>();
  protected readonly tabs = [
    { id: 'dossier', label: 'Dossier' },
    { id: 'pieces', label: 'Pièces' },
    { id: 'historique', label: 'Historique' },
  ] as const;
  protected readonly tab = signal<'dossier' | 'pieces' | 'historique'>('dossier');
  protected readonly detail = signal<RegistrationDetail | null>(null);
  protected readonly history = signal<RegistrationAuditEntry[]>([]);
  protected readonly error = signal('');
  protected readonly reason = signal('');
  protected readonly note = signal('');
  protected readonly decisions = computed(() => decisionsFor(this.row()));
  protected readonly label = computed(() => stateLabel(this.row().state));
  protected readonly tone = computed(() => stateTone(this.row().state));
  protected name = displayName;
  protected ini = initials;
  protected actionText = actionLabel;
  protected stateText = (s: string | null) => (s ? stateLabel(s) : '');
  protected needsReason = (d: string) => DECISIONS[d]?.needsReason ?? false;
  protected decisionLabel = (d: string) => DECISIONS[d]?.label ?? d;
  protected shortcut = (d: string) => (this.shortcuts() ? ({ VALIDATED: 'V', CORRECTION: 'C', REFUSED: 'R' } as Record<string, string>)[d] : '');

  constructor() {
    effect((onCleanup) => {
      const r = this.row();
      untracked(() => void this.load(r.familyId, r.youthId));
      // Indicateur « ouvert par » : informatif, renouvelé tant que la fiche reste ouverte.
      const ping = () => void firstValueFrom(this.api.presence(r.familyId, r.youthId)).catch(() => undefined);
      ping();
      const timer = setInterval(ping, 60000);
      onCleanup(() => clearInterval(timer));
    });
    // Un autre dossier : on repart d'un motif et d'une note vides, sur l'onglet Dossier.
    let last = '';
    effect(() => {
      const key = this.row().familyId + '/' + this.row().youthId;
      if (key === last) return;
      last = key;
      untracked(() => {
        this.reason.set('');
        this.note.set('');
        this.tab.set('dossier');
      });
    });
  }
  private async load(family: string, youth: string) {
    try {
      const [d, h] = await Promise.all([firstValueFrom(this.api.detail(family, youth)), firstValueFrom(this.api.history(family, youth))]);
      if (this.row().familyId !== family || this.row().youthId !== youth) return;
      this.detail.set(d);
      this.history.set(h);
      this.error.set('');
    } catch {
      this.error.set('Chargement du dossier impossible. Rien de ce qui est affiché ne doit être considéré à jour.');
    }
  }
  protected async addNote() {
    const r = this.row();
    try {
      this.history.set(await firstValueFrom(this.api.note(r.familyId, r.youthId, this.note().trim())));
      this.note.set('');
      this.error.set('');
    } catch {
      this.error.set('Note non enregistrée.');
    }
  }
  /** Rechargement demandé par la page après une décision ou une assignation. */
  async refresh() {
    const r = this.row();
    await this.load(r.familyId, r.youthId);
  }
}
