import { Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { SHARED_IMPORTS } from '../../shared/shared-imports';
import { DocumentViewer, previewKind } from './document-viewer';
export interface Piece {
  id: string;
  name: string;
  mime?: string;
  status: string;
  reason: string;
  createdAt?: string;
}
export const PIECE_STATUS: Record<string, { label: string; tone: string }> = {
  RECEIVED: { label: 'À vérifier', tone: 'warn' },
  ACCEPTED: { label: 'Acceptée', tone: 'ok' },
  CORRECTION: { label: 'Correction demandée', tone: 'danger' },
};
export const pieceKind = (p: Pick<Piece, 'mime'>) => ({ pdf: 'PDF', image: 'Image', none: 'Fichier' })[previewKind(p.mime ?? '')];
@Component({
  selector: 'app-staff-family-documents',
  imports: [...SHARED_IMPORTS, DatePipe, DocumentViewer],
  template: `
    <h3>Pièces administratives</h3>
    <p class="muted">Ne consignez ici aucune donnée médicale. Choisissez une pièce pour la voir.</p>
    @if (error()) {
      <p role="alert">{{ error() }}</p>
    }
    <div class="layout">
      <ul class="list" aria-label="Pièces déposées">
        @for (p of pieces(); track p.id) {
          <li>
            <button type="button" class="piece" [class.on]="selected()?.id === p.id" [attr.aria-pressed]="selected()?.id === p.id" (click)="select(p)">
              <span class="ico" aria-hidden="true">{{ kind(p) === 'PDF' ? '📄' : kind(p) === 'Image' ? '🖼️' : '📎' }}</span>
              <span class="txt">
                <strong>{{ p.name }}</strong>
                <span class="muted">{{ kind(p) }}@if (p.createdAt) { · déposée le {{ p.createdAt | date: 'dd/MM/yyyy HH:mm' : 'Europe/Paris' }} }</span>
              </span>
              <span class="tone" [attr.data-tone]="tone(p)">{{ statusText(p) }}</span>
            </button>
          </li>
        } @empty {
          <li class="muted">Aucune pièce déposée pour ce jeune.</li>
        }
      </ul>
      @if (selected(); as p) {
        <div class="detail">
          <app-document-viewer [url]="base() + '/' + p.id" [name]="p.name" [mime]="p.mime ?? 'application/pdf'" />
          @if (p.reason) {
            <p class="reason"><strong>Motif :</strong> {{ p.reason }}</p>
          }
          <div class="actions">
            <button tuiButton size="s" appearance="secondary" type="button" (click)="download(p)">Télécharger</button>
            <button tuiButton size="s" type="button" [disabled]="p.status === 'ACCEPTED'" (click)="review(p, 'ACCEPTED', '')">Accepter la pièce</button>
          </div>
          <label class="field" [for]="'piece-reason-' + p.id">Correction à demander (obligatoire, sans information médicale)</label>
          <input class="txt-in" [id]="'piece-reason-' + p.id" maxlength="500" [value]="reason()" (input)="reason.set($any($event.target).value)" />
          <button tuiButton size="s" appearance="secondary" type="button" [disabled]="!reason().trim()" (click)="review(p, 'CORRECTION', reason().trim())">
            Demander une nouvelle pièce
          </button>
        </div>
      }
    </div>
  `,
  styles: [
    `
      :host { display: block; }
      .muted { color: var(--allegria-muted, #6b6272); font-size: 0.85rem; }
      .layout { display: grid; gap: 0.9rem; }
      .list { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.4rem; }
      .piece { width: 100%; display: grid; grid-template-columns: auto 1fr auto; gap: 0.6rem; align-items: center; text-align: left; padding: 0.6rem 0.8rem; border: 1px solid var(--tui-border-normal, #ddd); border-radius: 10px; background: var(--tui-background-base, #fff); color: inherit; font: inherit; cursor: pointer; }
      .piece.on { border-color: var(--allegria-primary, #d4294f); box-shadow: inset 4px 0 0 var(--allegria-primary, #d4294f); }
      .txt { display: grid; min-width: 0; overflow-wrap: anywhere; }
      .ico { font-size: 1.4rem; }
      .tone { padding: 2px 10px; border-radius: 99px; font-size: 0.78rem; font-weight: 600; white-space: nowrap; background: #e6e1e8; color: #2a2230; }
      .tone[data-tone='warn'] { background: #ffe7b3; color: #3d2a00; }
      .tone[data-tone='danger'] { background: #ffc9d3; color: #5c0018; }
      .tone[data-tone='ok'] { background: #cdeedd; color: #0b3d25; }
      .detail { display: grid; gap: 0.6rem; }
      .reason { margin: 0; padding: 0.5rem 0.7rem; border-radius: 8px; background: #fff1cf; color: #5c3b00; }
      .actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
      .field { font-size: 0.85rem; }
      .txt-in { font: inherit; padding: 0.45rem 0.6rem; border: 1px solid var(--tui-border-normal, #ccc); border-radius: 8px; background: var(--tui-background-base, #fff); color: inherit; }
    `,
  ],
})
export class StaffFamilyDocuments implements OnInit {
  readonly family = input.required<string>();
  readonly youth = input.required<string>();
  private http = inject(HttpClient);
  protected pieces = signal<Piece[]>([]);
  protected selectedId = signal('');
  protected selected = computed(() => this.pieces().find((p) => p.id === this.selectedId()) ?? null);
  protected reason = signal('');
  protected error = signal('');
  protected kind = pieceKind;
  protected tone = (p: Piece) => PIECE_STATUS[p.status]?.tone ?? 'neutral';
  protected statusText = (p: Piece) => PIECE_STATUS[p.status]?.label ?? p.status;
  protected base = () => '/api/family-registrations/' + this.family() + '/youths/' + this.youth() + '/documents';
  async ngOnInit() {
    try {
      const list = await firstValueFrom(this.http.get<Piece[]>(this.base()));
      this.pieces.set(list);
      // La pièce à vérifier en premier est ouverte d'office : c'est ce que la personne vient faire.
      const first = list.find((p) => p.status === 'RECEIVED') ?? list[0];
      if (first) this.selectedId.set(first.id);
    } catch {
      this.error.set('Pièces indisponibles');
    }
  }
  protected select(p: Piece) {
    this.selectedId.set(p.id);
    this.reason.set('');
  }
  protected async review(p: Piece, status: string, reason: string) {
    try {
      this.pieces.set(await firstValueFrom(this.http.patch<Piece[]>(this.base() + '/' + p.id, { status, reason })));
      this.reason.set('');
      this.error.set('');
    } catch {
      this.error.set('Statut non enregistré. Un motif est requis pour une correction.');
    }
  }
  protected async download(p: Piece) {
    try {
      const blob = await firstValueFrom(this.http.get(this.base() + '/' + p.id, { responseType: 'blob' })),
        url = URL.createObjectURL(blob),
        a = document.createElement('a');
      a.href = url;
      a.download = p.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      this.error.set('Téléchargement indisponible');
    }
  }
}
