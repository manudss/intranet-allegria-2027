import { ActivatedRoute, RouterLink } from '@angular/router';
import { DomSanitizer } from '@angular/platform-browser';
import type { SafeResourceUrl } from '@angular/platform-browser';
import { FamilyAdministrativeDetail } from './administrative-detail';
import { AuthService } from '../../core/auth.service';
import type { YouthAdministrativeSnapshot, HealthSignal, HealthStatus } from '@mej-allegria/shared';
import { FOOD_ALLERGEN_LABELS, HEALTH_SIGNAL_LABELS, HEALTH_STATUS_LABELS, HEALTH_SIGNALS } from '@mej-allegria/shared';
import { Component, HostListener, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { HEALTH_FORM_PAGES, HEALTH_MODEL_ITEMS, HEALTH_EXTRA_FIELDS, HEALTH_WEB_ITEMS } from '@mej-allegria/shared';
import type { YouthIdentity, FamilyContact, StructuredHealth } from '@mej-allegria/shared';
import { SHARED_IMPORTS } from '../../shared/shared-imports';
import {
  EMPTY_HEALTH_FILTERS, HEALTH_HIDE_SIGNALS_KEY, HEALTH_VIEWS, HEALTH_VIEW_KEY, KANBAN_COLUMNS, QUEUE_STATUS,
  activeFilterCount, displayName, filterRows, healthCounts, initials, neighbour, rowKey, sortRows, statusTone,
} from './health-logic';
import type { HealthBoard, HealthBoardRow, HealthFilters, HealthGroup, HealthView } from './health-logic';

interface Detail {
  identity: YouthIdentity;
  contact: FamilyContact;
  health: StructuredHealth;
  email?: string;
  administrative?: YouthAdministrativeSnapshot | null;
  administrativeNotice?: string;
}
interface Note { id: number; author: string; body: string; createdAt: string }
interface JournalEntry { id: number; action: string; actor: string; fromState: string | null; toState: string | null; detail: string | null; createdAt: string }
interface InfoRequest { id: number; question: string; kind: string; requestedBy: string; requestedAt: string; answer: string | null }
type Tab = 'preview' | 'details' | 'notes' | 'journal';
type Decision = 'VALIDATED' | 'FOLLOW_UP';
const REQUEST_KINDS = [
  { id: 'DETAIL', label: 'Précision' },
  { id: 'DOCUMENT', label: 'Document' },
  { id: 'VACCINE', label: 'Vaccin' },
];
const ACTION_LABELS: Record<string, string> = {
  HEALTH_STATUS: 'Statut', HEALTH_NOTE: 'Note', HEALTH_GROUP: 'Groupe de suivi', HEALTH_ASSIGN: 'Assignation', HEALTH_INFO_REQUEST: 'Demande à la famille',
};
@Component({
  selector: 'app-family-health-staff',
  imports: [...SHARED_IMPORTS, FamilyAdministrativeDetail, RouterLink],
  styleUrl: './family-health-staff.scss',
  template: `<app-page-layout
    title="Dossiers sanitaires"
    description="Accès réservé à l'équipe santé habilitée. Version transmise par la famille. Toute ouverture est journalisée. Ne recopiez aucune donnée médicale ailleurs."
  >
    <button actions tuiButton type="button" (click)="reload()">Actualiser</button>
    @if (demo()) {
      <p class="demo-banner" role="note">
        <strong>Démonstration : données fictives uniquement.</strong> Aucune donnée de santé réelle ne doit être saisie sur cet environnement.
      </p>
    }
    @if (error()) { <p role="alert" class="alert">{{ error() }}</p> }
    @if (notice()) { <p role="status" class="notice">{{ notice() }}</p> }
    @if (loaded()) {
      <div class="counters" role="group" aria-label="Compteurs">
        <button type="button" class="counter warn" [class.on]="f().status === 'TO_REVIEW'" (click)="setStatus('TO_REVIEW')"><strong>{{ counts().toReview }}</strong><span>À examiner</span></button>
        <button type="button" class="counter info" [class.on]="f().status === 'INFO_REQUESTED'" (click)="setStatus('INFO_REQUESTED')"><strong>{{ counts().infoRequested }}</strong><span>Infos demandées</span></button>
        <button type="button" class="counter danger" [class.on]="f().status === 'FOLLOW_UP'" (click)="setStatus('FOLLOW_UP')"><strong>{{ counts().followUp }}</strong><span>En suivi</span></button>
        <button type="button" class="counter warn" [class.on]="f().attestation" (click)="patch({ attestation: !f().attestation })"><strong>{{ counts().missingAttestation }}</strong><span>Attestation manquante</span></button>
        <button type="button" class="counter ok" (click)="selectBulk()"><strong>{{ counts().bulk }}</strong><span>Sans signal à valider en lot</span></button>
      </div>
      <div class="toolbar">
        <tui-textfield>
          <label tuiLabel for="health-search">Rechercher (nom, ville)</label>
          <input tuiInput id="health-search" [value]="f().q" (input)="patch({ q: $any($event.target).value })" />
        </tui-textfield>
        <label class="field">Assigné
          <select [value]="f().assignee" (change)="patch({ assignee: $any($event.target).value })">
            <option value="">Tous</option><option value="me">Moi</option><option value="none">Non assignés</option>
            @for (m of staff(); track m) { <option [value]="m">{{ name(m) }}</option> }
          </select>
        </label>
        <label class="field">Signal
          <select [value]="f().signal" (change)="patch({ signal: $any($event.target).value })">
            <option value="">Tous</option><option value="NONE">Aucun signal</option>
            @for (s of signalIds; track s) { <option [value]="s">{{ signalLabels[s] }}</option> }
          </select>
        </label>
        <label class="field">Groupe de suivi
          <select [value]="f().group" (change)="patch({ group: $any($event.target).value })">
            <option value="">Tous</option><option value="none">Sans groupe</option>
            @for (g of groups(); track g.id) { <option [value]="'' + g.id">{{ g.name }}</option> }
          </select>
        </label>
        <label class="field">Tri
          <select [value]="f().sort" (change)="patch({ sort: $any($event.target).value })">
            <option value="priority">Problèmes d'abord</option><option value="recent">Plus récents</option><option value="name">Nom</option>
          </select>
        </label>
        <label class="check"><input type="checkbox" [checked]="hideSignals()" (change)="setHideSignals($any($event.target).checked)" /> Masquer les signaux</label>
        <div class="views" role="group" aria-label="Affichage">
          @for (v of views; track v.id) {
            <button type="button" [attr.aria-pressed]="view() === v.id" [class.on]="view() === v.id" (click)="setView(v.id)"><span aria-hidden="true">{{ v.icon }}</span> {{ v.label }}</button>
          }
        </div>
      </div>
      @if (view() !== 'kanban') {
        <div class="chips" role="group" aria-label="Filtrer par statut">
          <button type="button" class="chip" [class.on]="!f().status" (click)="setStatus('')">Tous <i>{{ counts().all }}</i></button>
          <button type="button" class="chip" [class.on]="f().status === queueKey" (click)="setStatus(queueKey)">À traiter <i>{{ counts().queue }}</i></button>
          <button type="button" class="chip" [class.on]="f().status === 'FOLLOW_UP'" (click)="setStatus('FOLLOW_UP')">En suivi <i>{{ counts().followUp }}</i></button>
          <button type="button" class="chip" [class.on]="f().status === 'VALIDATED'" (click)="setStatus('VALIDATED')">Validés <i>{{ counts().validated }}</i></button>
          @if (filterCount()) { <button type="button" class="chip" (click)="reset()">Réinitialiser les filtres</button> }
        </div>
      }

      @switch (view()) {
        @case ('list') {
          @if (selection().size) {
            <div class="bulk" role="region" aria-label="Actions groupées">
              <strong>{{ selection().size }} sélectionné(s)</strong>
              <button tuiButton size="s" type="button" [disabled]="busy()" (click)="bulkValidate()">Valider, rien à signaler</button>
              <button tuiButton size="s" appearance="secondary" type="button" [disabled]="busy()" (click)="bulkFollowUp()">Classer en suivi</button>
              <button tuiButton size="s" appearance="secondary" type="button" [disabled]="busy()" (click)="bulkAssign()">M'assigner</button>
              <button tuiButton size="s" appearance="flat" type="button" (click)="clearSelection()">Tout désélectionner</button>
            </div>
          }
          <div class="tablewrap">
            <table>
              <caption class="sr">Dossiers sanitaires</caption>
              <thead>
                <tr>
                  <th scope="col"><input type="checkbox" aria-label="Sélectionner les dossiers affichés" [checked]="allSelected()" (change)="toggleAll($any($event.target).checked)" /></th>
                  <th scope="col">Jeune</th><th scope="col">Statut santé</th><th scope="col">Signaux</th><th scope="col">Suivi</th><th scope="col">Assigné</th>
                </tr>
              </thead>
              <tbody>
                @for (r of shown(); track key(r)) {
                  <tr [class.sel]="selectedKey() === key(r)">
                    <td><input type="checkbox" [attr.aria-label]="'Sélectionner ' + r.name" [checked]="selection().has(key(r))" (change)="toggle(r, $any($event.target).checked)" /></td>
                    <td>
                      <button type="button" class="link" (click)="open(r)"><strong>{{ r.name }}</strong></button>
                      <div class="muted">{{ r.age ?? '?' }} ans · {{ r.branch || '—' }} · {{ r.city || '—' }}</div>
                    </td>
                    <td><span class="tone" [attr.data-tone]="tone(r)">{{ statusLabel(r) }}</span>@if (!r.attested) { <div class="muted warnt">Attestation manquante</div> }</td>
                    <td><ng-container *ngTemplateOutlet="pills; context: { r: r }" /></td>
                    <td><ng-container *ngTemplateOutlet="groupsOf; context: { r: r }" /></td>
                    <td>@if (r.assignee) { <span class="avatar" [title]="name(r.assignee)">{{ ini(r.assignee) }}</span> } @else { <span class="muted">Non assigné</span> }</td>
                  </tr>
                } @empty {
                  <tr><td colspan="6" class="muted">Aucun dossier sanitaire ne correspond. La collecte peut aussi être non activée.</td></tr>
                }
              </tbody>
            </table>
          </div>
          <div class="pager">
            <span class="muted">{{ shown().length }} affiché(s) sur {{ filtered().length }}</span>
            @if (filtered().length > limit()) { <button tuiButton size="s" appearance="secondary" type="button" (click)="limit.set(limit() + 50)">Charger plus</button> }
          </div>
        }
        @case ('kanban') {
          <p class="muted">Un dossier par carte, rangé par statut santé. Les cartes « En suivi » sont regroupées par groupe de suivi.</p>
          <div class="board">
            @for (c of columns; track c.id) {
              <section class="col" [attr.aria-label]="c.label">
                <h3>{{ c.label }} <span class="chip">{{ colRows(c.id).length }}</span></h3>
                @if (c.id === 'TO_REVIEW' && counts().bulk) {
                  <button tuiButton size="s" type="button" [disabled]="busy()" (click)="validateAllBulk()">Tout valider ({{ counts().bulk }} sans signal)</button>
                }
                @if (c.id === 'FOLLOW_UP') {
                  @for (g of groups(); track g.id) {
                    @if (groupRows(g.id).length) {
                      <h4>{{ g.name }} <span class="muted">{{ groupRows(g.id).length }}</span></h4>
                      @for (r of groupRows(g.id); track key(r)) { <ng-container *ngTemplateOutlet="card; context: { r: r }" /> }
                    }
                  }
                  @if (ungrouped().length) {
                    <h4>Sans groupe <span class="muted">{{ ungrouped().length }}</span></h4>
                    @for (r of ungrouped(); track key(r)) { <ng-container *ngTemplateOutlet="card; context: { r: r }" /> }
                  }
                  <button tuiButton size="s" appearance="secondary" type="button" (click)="newGroup.set(true)">+ Nouveau groupe</button>
                } @else {
                  @for (r of colRows(c.id).slice(0, colLimit()); track key(r)) { <ng-container *ngTemplateOutlet="card; context: { r: r }" /> } @empty { <p class="muted">Aucun dossier.</p> }
                  @if (colRows(c.id).length > colLimit()) {
                    <button type="button" tuiButton size="s" appearance="secondary" (click)="colLimit.set(colLimit() + 20)">Charger plus ({{ colRows(c.id).length - colLimit() }})</button>
                  }
                }
              </section>
            }
          </div>
        }
        @case ('queue') {
          <div class="queue">
            <nav aria-label="File de traitement" class="qlist">
              @for (r of shown(); track key(r)) {
                <button type="button" class="qitem" [class.sel]="selectedKey() === key(r)" [attr.aria-current]="selectedKey() === key(r) ? 'true' : null" (click)="open(r)">
                  <strong>{{ r.name }}</strong>
                  <span class="tone" [attr.data-tone]="tone(r)">{{ statusLabel(r) }}</span>
                  <ng-container *ngTemplateOutlet="pills; context: { r: r }" />
                </button>
              } @empty { <p class="muted">Plus aucun dossier à traiter avec ces filtres.</p> }
              @if (filtered().length > limit()) { <button tuiButton size="s" appearance="secondary" type="button" (click)="limit.set(limit() + 50)">Charger plus</button> }
            </nav>
            <div class="qdetail">
              @if (selectedRow(); as r) {
                <div class="qnav">
                  <button type="button" tuiButton size="s" appearance="secondary" (click)="step(-1)">‹ Précédent</button>
                  <span class="muted">{{ position() }}</span>
                  <button type="button" tuiButton size="s" appearance="secondary" (click)="step(1)">Suivant ›</button>
                  <span class="muted">Raccourcis : V valider · S suivi · I demander des infos</span>
                </div>
                <ng-container *ngTemplateOutlet="panel; context: { r: r }" />
              } @else { <p class="muted">Choisissez un dossier dans la file. V valide, S classe en suivi, I demande des infos.</p> }
            </div>
          </div>
        }
      }
      @if (view() !== 'queue' && selectedRow(); as r) {
        <div class="backdrop" data-testid="drawer-backdrop" (click)="close()" aria-hidden="true"></div>
        <aside class="drawer" role="dialog" aria-label="Fiche sanitaire">
          <div class="drawerbar">
            <span class="muted">Fiche sanitaire</span>
            <button type="button" class="xbtn" data-testid="drawer-close" aria-label="Fermer la fiche" (click)="close()">✕</button>
          </div>
          <ng-container *ngTemplateOutlet="panel; context: { r: r }" />
        </aside>
      }
    }

    <ng-template #pills let-r="r">
      @if (hideSignals()) { <span class="muted">Signaux masqués</span> } @else {
        <span class="pills">
          @for (s of r.signals; track s) { <span class="pill" [attr.data-signal]="s">{{ signalLabels[s] }}</span> } @empty { <span class="muted">Aucun</span> }
        </span>
      }
    </ng-template>
    <ng-template #groupsOf let-r="r">
      @for (id of r.groupIds; track id) { <span class="gtag">{{ groupName(id) }}</span> } @empty { <span class="muted">—</span> }
    </ng-template>
    <ng-template #card let-r="r">
      <article class="kcard" [class.sel]="selectedKey() === key(r)">
        <button type="button" class="link" (click)="open(r)"><strong>{{ r.name }}</strong></button>
        <div class="muted">{{ r.age ?? '?' }} ans · {{ r.branch || '—' }} · {{ r.city || '—' }}</div>
        <ng-container *ngTemplateOutlet="pills; context: { r: r }" />
        @if (!r.attested) { <div class="muted warnt">Attestation manquante</div> }
        <div class="kfoot">
          @if (r.assignee) { <span class="avatar" [title]="name(r.assignee)">{{ ini(r.assignee) }}</span> } @else { <span class="muted">Non assigné</span> }
          @if (r.notes) { <span class="muted">{{ r.notes }} note(s)</span> }
        </div>
      </article>
    </ng-template>

    <ng-template #panel let-r="r">
      <header class="phead">
        <div>
          <h2>{{ r.name }}</h2>
          <div class="muted">{{ r.age ?? '?' }} ans · {{ r.branch || '—' }} · {{ r.city || '—' }}</div>
        </div>
        <span class="tone" [attr.data-tone]="tone(r)">{{ statusLabel(r) }}</span>
      </header>
      <div class="decision" role="group" aria-label="Décision">
        <button tuiButton size="s" type="button" [disabled]="busy() || !r.attested" (click)="decide(r, 'VALIDATED')">Valider</button>
        <button tuiButton size="s" appearance="secondary" type="button" [disabled]="busy()" (click)="decide(r, 'FOLLOW_UP')">Classer en suivi</button>
        <button tuiButton size="s" appearance="secondary" type="button" [disabled]="busy()" (click)="askInfo.set(true)">Demander des infos</button>
        @if (!r.attested) { <span class="muted warnt">Validation impossible sans attestation de la famille.</span> }
        @if (r.status === 'FOLLOW_UP' && r.followUpBy) { <span class="muted">Classé en suivi par {{ name(r.followUpBy) }}. Second regard : une autre personne valide.</span> }
      </div>
      <div class="meta">
        <label class="field">Assigné à
          <select [value]="r.assignee || ''" (change)="assign(r, $any($event.target).value)">
            <option value="">Non assigné</option><option [value]="me()">Moi</option>
            @for (m of staff(); track m) { @if (m !== me()) { <option [value]="m">{{ name(m) }}</option> } }
          </select>
        </label>
        <div class="field">Groupes de suivi
          <div class="gchips">
            @for (g of groups(); track g.id) {
              <button type="button" class="chip" [class.on]="r.groupIds.includes(g.id)" [attr.aria-pressed]="r.groupIds.includes(g.id)" (click)="toggleGroup(r, g.id)">{{ g.name }}</button>
            }
            <button type="button" class="chip" (click)="newGroup.set(true)">+ Nouveau groupe</button>
          </div>
        </div>
      </div>
      @if (!hideSignals() && r.signals.length) {
        <p class="pills"><span class="muted">À retenir :</span> @for (s of r.signals; track s) { <span class="pill" [attr.data-signal]="s">{{ signalLabels[s] }}</span> }</p>
      }
      <div class="tabs" role="tablist">
        @for (t of tabs; track t.id) {
          <button type="button" role="tab" [attr.aria-selected]="tab() === t.id" [class.on]="tab() === t.id" (click)="setTab(t.id)">{{ t.label }}</button>
        }
      </div>
      @switch (tab()) {
        @case ('preview') {
          @if (pdfUrl()) { <iframe class="pdf" title="Fiche sanitaire telle que la famille la voit" [src]="pdfUrl()!"></iframe> }
          @else if (loadingDetail()) { <p class="muted">Chargement de la fiche…</p> }
          @else { <p class="muted">Aperçu indisponible. Ouvrez l'onglet Détails.</p> }
        }
        @case ('details') {
          @if (detail()) {
            <p>Responsable : {{ detail()!.contact.name }} · {{ detail()!.contact.phone }}. Urgence : {{ detail()!.contact.emergencyName }} · {{ detail()!.contact.emergencyPhone }}</p>
      @if (detail()!.administrative; as administrative) {
        <details open>
          <summary>Dossier administratif transmis</summary>
          <p>{{ detail()!.administrativeNotice }}</p>
          <app-family-administrative-detail
            [youth]="administrative"
            [contact]="detail()!.contact"
            [email]="detail()!.email || ''"
            contactNotice="Contacts de la version transmise, pas ceux d’un brouillon en cours."
          />
          @if (administrative.participantId) {
            <p>
              <a
                [routerLink]="['/participants']"
                [queryParams]="{ participant: administrative.participantId }"
                >Ouvrir la fiche Participant</a
              >
            </p>
          }
          @if (administrative.participantId && auth.hasAnyRole(['ADMIN', 'COORDINATOR'])) {
            <p>
              <a
                [routerLink]="['/inscriptions-familles']"
                [queryParams]="{ participant: administrative.participantId }"
                >Suivi administratif actuel</a
              >
            </p>
          }
        </details>
      } @else {
        <p>{{ detail()!.administrativeNotice }}</p>
      }
      <h3>Attestation sanitaire transmise</h3>
      @if (detail()!.health.signature; as signature) {
        <p>
          {{ signature.name }} ·
          {{ signature.capacity === 'LEGAL' ? 'Représentant légal' : 'Jeune majeur' }} ·
          {{ signature.at | date: 'dd/MM/yyyy HH:mm' : 'Europe/Paris' }}
        </p>
        <p class="digest">Empreinte : {{ signature.digest }}</p>
      }
      <h3>Catégories alimentaires déclarées</h3>
      <ul>
        @for (allergen of detail()!.health.foodAllergens; track allergen) {
          <li>{{ allergenLabels[allergen] || allergen }}</li>
        } @empty {
          <li>Aucune catégorie sélectionnée. Ne permet pas de conclure à l’absence d’allergie.</li>
        }
      </ul>
      <button tuiButton (click)="download()">Télécharger la fiche complète</button>
      @if (hasExtraFields()) {
        <section>
          <h3>Compléments de la fiche web</h3>
          <dl>
            @for (field of extraFields; track field[0]) {
              @if (detail()!.health.answers[field[0]]) {
                <dt>{{ field[1] }}</dt>
                <dd>{{ detail()!.health.answers[field[0]] }}</dd>
              }
            }
          </dl>
          <p>Les compléments sont des déclarations de la famille. Un champ vide ne vaut pas Non.</p>
        </section>
      }
      @for (p of pages; track p.title; let pageIndex = $index) {
        @if (pageHasContent(pageIndex)) {
          <details open>
            <summary>{{ p.title }}</summary>
            <dl>
              @for (f of p.fields; track f[0]) {
                @if (detail()!.health.answers[f[0]]; as answer) {
                  <dt>{{ f[1] }}</dt>
                  <dd>{{ answer }}</dd>
                }
              }
              @for (item of pageYesItems(pageIndex); track item.id) {
                <dt>Choix explicite : {{ item.label }}</dt>
                <dd>Oui</dd>
              }
            </dl>
            @if (pageNoLabels(pageIndex); as noLabels) {
              @if (noLabels) { <p class="muted">Déclaré non : {{ noLabels }}.</p> }
            }
          </details>
        }
      }

            <button tuiButton type="button" (click)="download()">Télécharger la fiche complète</button>
          } @else { <p class="muted">Chargement…</p> }
        }
        @case ('notes') {
          <p class="muted">Notes internes entre gestionnaires. Elles ne sont pas chiffrées : pas de donnée médicale détaillée.</p>
          <label class="field">Nouvelle note
            <textarea rows="3" maxlength="2000" [value]="noteText()" (input)="noteText.set($any($event.target).value)"></textarea>
          </label>
          <button tuiButton size="s" type="button" [disabled]="busy() || !noteText().trim()" (click)="addNote(r)">Ajouter la note</button>
          @for (n of notes(); track n.id) {
            <article class="note"><div class="muted">{{ name(n.author) }} · {{ n.createdAt | date: 'dd/MM/yyyy HH:mm' : 'Europe/Paris' }}</div><p>{{ n.body }}</p></article>
          } @empty { <p class="muted">Aucune note.</p> }
          @if (requests().length) {
            <h3>Demandes à la famille</h3>
            @for (q of requests(); track q.id) {
              <article class="note"><div class="muted">{{ kindLabel(q.kind) }} · {{ name(q.requestedBy) }} · {{ q.requestedAt | date: 'dd/MM/yyyy' : 'Europe/Paris' }}</div><p>{{ q.question }}</p>
                <div class="muted">{{ q.answer ? 'Réponse reçue.' : 'En attente de réponse.' }}</div></article>
            }
          }
        }
        @case ('journal') {
          @for (j of journal(); track j.id) {
            <article class="note"><div class="muted">{{ j.createdAt | date: 'dd/MM/yyyy HH:mm' : 'Europe/Paris' }} · {{ name(j.actor) }}</div>
              <strong>{{ actionLabel(j.action) }}</strong>@if (j.fromState || j.toState) { <span> : {{ stateText(j.fromState) }} → {{ stateText(j.toState) }}</span> }
              @if (j.detail) { <div class="muted">{{ j.detail }}</div> }</article>
          } @empty { <p class="muted">Aucun événement.</p> }
        }
      }
    </ng-template>

    @if (askInfo() && selectedRow(); as r) {
      <div class="overlay" (click)="askInfo.set(false)" aria-hidden="true"></div>
      <div class="dialog" role="dialog" aria-label="Demander des infos à la famille">
        <h2>Demander des infos à la famille</h2>
        <label class="field">Type de demande
          <select [value]="reqKind()" (change)="reqKind.set($any($event.target).value)">
            @for (k of requestKinds; track k.id) { <option [value]="k.id">{{ k.label }}</option> }
          </select>
        </label>
        <label class="field">Question vue par la famille
          <textarea rows="4" maxlength="1000" [value]="reqText()" (input)="reqText.set($any($event.target).value)"></textarea>
        </label>
        <p class="muted">L'e-mail envoyé à la famille ne contient qu'un texte neutre, sans donnée de santé. Ne mentionnez pas de détail médical dans la question.</p>
        <div class="buttons">
          <button tuiButton type="button" [disabled]="busy() || reqText().trim().length < 5" (click)="sendInfo(r)">Envoyer la demande</button>
          <button tuiButton appearance="secondary" type="button" (click)="askInfo.set(false)">Annuler</button>
        </div>
      </div>
    }
    @if (newGroup()) {
      <div class="overlay" (click)="newGroup.set(false)" aria-hidden="true"></div>
      <div class="dialog" role="dialog" aria-label="Nouveau groupe de suivi">
        <h2>Nouveau groupe de suivi</h2>
        <label class="field">Nom du groupe
          <input maxlength="60" [value]="groupName_()" (input)="groupName_.set($any($event.target).value)" />
        </label>
        <div class="buttons">
          <button tuiButton type="button" [disabled]="busy() || groupName_().trim().length < 2" (click)="createGroup()">Créer</button>
          <button tuiButton appearance="secondary" type="button" (click)="newGroup.set(false)">Annuler</button>
        </div>
      </div>
    }
  </app-page-layout>`,
})
export class FamilyHealthStaffPage implements OnInit, OnDestroy {
  protected auth = inject(AuthService);
  private route = inject(ActivatedRoute);
  private http = inject(HttpClient);
  private sanitizer = inject(DomSanitizer);
  protected allergenLabels: Record<string, string> = FOOD_ALLERGEN_LABELS;
  protected modelItems = [...HEALTH_MODEL_ITEMS, ...HEALTH_WEB_ITEMS];
  protected extraFields = HEALTH_EXTRA_FIELDS;
  protected pages = HEALTH_FORM_PAGES;
  protected signalIds: readonly HealthSignal[] = HEALTH_SIGNALS;
  protected signalLabels: Record<string, string> = HEALTH_SIGNAL_LABELS;
  protected views = HEALTH_VIEWS;
  protected columns = KANBAN_COLUMNS;
  protected queueKey = QUEUE_STATUS;
  protected requestKinds = REQUEST_KINDS;
  protected tabs: { id: Tab; label: string }[] = [
    { id: 'preview', label: 'Aperçu' }, { id: 'details', label: 'Détails' }, { id: 'notes', label: 'Notes' }, { id: 'journal', label: 'Journal' },
  ];
  protected presenceLabel(value?: string) {
    return value === 'YES' ? 'Oui' : value === 'NO' ? 'Non' : 'Non renseigné';
  }

  protected hasExtraFields(): boolean {
    const d = this.detail();
    return !!d && this.extraFields.some(([key]) => !!d.health.answers[key]);
  }

  protected pageItems(pageIndex: number) {
    return this.modelItems.filter((i) => i.page === pageIndex);
  }
  protected pageYesItems(pageIndex: number) {
    const d = this.detail();
    return this.pageItems(pageIndex).filter((i) => d?.health.presence?.[i.id] === 'YES');
  }
  protected pageNoLabels(pageIndex: number): string {
    const d = this.detail();
    return this.pageItems(pageIndex)
      .filter((i) => d?.health.presence?.[i.id] === 'NO')
      .map((i) => i.label)
      .join(', ');
  }
  protected pageHasContent(pageIndex: number): boolean {
    const d = this.detail();
    if (!d) return false;
    const p = this.pages[pageIndex];
    return (
      p.fields.some(([key]) => !!d.health.answers[key]) ||
      this.pageYesItems(pageIndex).length > 0 ||
      this.pageNoLabels(pageIndex).length > 0
    );
  }

  protected board = signal<HealthBoard | null>(null);
  protected loaded = computed(() => this.board() !== null);
  protected f = signal<HealthFilters>({ ...EMPTY_HEALTH_FILTERS });
  protected view = signal<HealthView>('list');
  protected hideSignals = signal(false);
  protected selection = signal<Set<string>>(new Set());
  protected selectedKey = signal<string | null>(null);
  protected limit = signal(50);
  protected colLimit = signal(20);
  protected tab = signal<Tab>('preview');
  protected error = signal('');
  protected notice = signal('');
  protected demo = signal(false);
  protected busy = signal(false);
  protected detail = signal<Detail | null>(null);
  protected notes = signal<Note[]>([]);
  protected journal = signal<JournalEntry[]>([]);
  protected requests = signal<InfoRequest[]>([]);
  protected pdfUrl = signal<SafeResourceUrl | null>(null);
  private pdfRaw: string | null = null;
  protected loadingDetail = signal(false);
  protected noteText = signal('');
  protected askInfo = signal(false);
  protected reqText = signal('');
  protected reqKind = signal('DETAIL');
  protected newGroup = signal(false);
  protected groupName_ = signal('');

  protected staff = computed(() => this.board()?.staff ?? []);
  protected groups = computed<HealthGroup[]>(() => this.board()?.groups ?? []);
  protected me = computed(() => this.board()?.me ?? '');
  private all = computed(() => this.board()?.rows ?? []);
  protected counts = computed(() => healthCounts(this.all()));
  protected filtered = computed(() => sortRows(filterRows(this.all(), this.f(), this.me()), this.f().sort));
  protected shown = computed(() => this.filtered().slice(0, this.limit()));
  protected filterCount = computed(() => activeFilterCount(this.f()));
  protected selectedRow = computed(() => this.all().find((r) => rowKey(r) === this.selectedKey()) ?? null);
  protected allSelected = computed(() => this.shown().length > 0 && this.shown().every((r) => this.selection().has(rowKey(r))));
  protected ungrouped = computed(() => this.filtered().filter((r) => r.status === 'FOLLOW_UP' && !r.groupIds.length));
  protected position = computed(() => {
    const i = this.filtered().findIndex((r) => rowKey(r) === this.selectedKey());
    return i < 0 ? '' : i + 1 + ' / ' + this.filtered().length;
  });

  protected key = rowKey;
  protected name = displayName;
  protected ini = initials;
  protected tone = (r: HealthBoardRow) => statusTone(r.status);
  protected statusLabel = (r: HealthBoardRow) => HEALTH_STATUS_LABELS[r.status];
  protected kindLabel = (k: string) => REQUEST_KINDS.find((x) => x.id === k)?.label ?? k;
  protected actionLabel = (a: string) => ACTION_LABELS[a] ?? a;
  protected stateText = (s: string | null) => (s ? (HEALTH_STATUS_LABELS[s as HealthStatus] ?? s) : '—');
  protected groupName = (id: number) => this.groups().find((g) => g.id === id)?.name ?? '';
  protected colRows(status: HealthStatus) {
    return this.filtered().filter((r) => r.status === status);
  }
  protected groupRows(id: number) {
    return this.filtered().filter((r) => r.status === 'FOLLOW_UP' && r.groupIds.includes(id));
  }

  async ngOnInit() {
    const saved = localStorage.getItem(HEALTH_VIEW_KEY);
    if (saved === 'list' || saved === 'kanban' || saved === 'queue') this.view.set(saved);
    this.hideSignals.set(localStorage.getItem(HEALTH_HIDE_SIGNALS_KEY) === '1');
    try {
      const m = await firstValueFrom(this.http.get<{ mode: string }>('/api/family-health/mode')).catch(() => null);
      this.demo.set(m?.mode === 'demo');
      if (m?.mode === 'closed') {
        this.error.set('Collecte sanitaire non activée sur cet environnement (circuit à qualifier). Un administrateur peut l’ouvrir en démonstration.');
        return;
      }
      await this.reload();
      const participant = this.route.snapshot.queryParamMap.get('participant');
      if (participant) {
        const row = this.all().find((r) => String(r.participantId) === participant);
        if (row) await this.open(row);
        else this.error.set('Aucune fiche sanitaire transmise disponible pour ce participant.');
      }
    } catch {
      this.error.set('Accès santé indisponible. Habilitation et activation du circuit requises.');
    }
  }
  ngOnDestroy() {
    this.revokePdf();
  }
  protected async reload() {
    try {
      this.board.set(await firstValueFrom(this.http.get<HealthBoard>('/api/family-health/board')));
    } catch {
      this.error.set('Accès santé indisponible. Habilitation et activation du circuit requises.');
    }
  }

  protected patch(p: Partial<HealthFilters>) {
    this.f.update((x) => ({ ...x, ...p }));
    this.limit.set(50);
  }
  protected setStatus(s: string) {
    this.patch({ status: this.f().status === s ? '' : s });
  }
  protected reset() {
    this.f.set({ ...EMPTY_HEALTH_FILTERS });
  }
  protected setView(v: HealthView) {
    this.view.set(v);
    localStorage.setItem(HEALTH_VIEW_KEY, v);
    if (v === 'queue') {
      if (!this.f().status) this.patch({ status: QUEUE_STATUS });
      if (!this.selectedRow() && this.filtered()[0]) void this.open(this.filtered()[0]);
    }
  }
  protected setHideSignals(v: boolean) {
    this.hideSignals.set(v);
    localStorage.setItem(HEALTH_HIDE_SIGNALS_KEY, v ? '1' : '0');
  }
  protected selectBulk() {
    this.view.set('list');
    this.f.set({ ...EMPTY_HEALTH_FILTERS, signal: 'NONE', status: 'TO_REVIEW' });
    this.selection.set(new Set(this.all().filter((r) => r.bulkOk).map(rowKey)));
  }

  protected toggle(r: HealthBoardRow, on: boolean) {
    const s = new Set(this.selection());
    if (on) s.add(rowKey(r));
    else s.delete(rowKey(r));
    this.selection.set(s);
  }
  protected clearSelection() {
    this.selection.set(new Set());
  }
  protected toggleAll(on: boolean) {
    const s = new Set(this.selection());
    for (const r of this.shown()) {
      if (on) s.add(rowKey(r));
      else s.delete(rowKey(r));
    }
    this.selection.set(s);
  }
  private selectedRows() {
    return this.all().filter((r) => this.selection().has(rowKey(r)));
  }

  private async run(job: () => Promise<unknown>, ok?: string) {
    this.busy.set(true);
    this.error.set('');
    try {
      await job();
      if (ok) this.notice.set(ok);
    } catch (e) {
      const msg = (e as { error?: { message?: string } })?.error?.message;
      this.error.set(msg || 'Action impossible.');
    } finally {
      this.busy.set(false);
    }
  }
  private async refreshOpen() {
    await this.reload();
    const r = this.selectedRow();
    if (r) await Promise.all([this.loadNotes(r), this.loadJournal(r), this.loadRequests(r)]);
  }
  private url(r: { familyId: string; youthId: string }, tail = '') {
    return '/api/family-health/' + r.familyId + '/youths/' + r.youthId + tail;
  }

  protected bulkValidate() {
    const items = this.selectedRows().map((r) => ({ family: r.familyId, youth: r.youthId }));
    return this.run(async () => {
      const res = await firstValueFrom(this.http.post<{ validated: number; skipped: number }>('/api/family-health/bulk-validate', { items }));
      this.notice.set(res.validated + ' dossier(s) validé(s)' + (res.skipped ? ', ' + res.skipped + ' ignoré(s) (signal, attestation ou statut)' : '') + '.');
      this.selection.set(new Set());
      await this.reload();
    });
  }
  protected validateAllBulk() {
    const items = this.all().filter((r) => r.bulkOk).map((r) => ({ family: r.familyId, youth: r.youthId }));
    return this.run(async () => {
      const res = await firstValueFrom(this.http.post<{ validated: number }>('/api/family-health/bulk-validate', { items }));
      this.notice.set(res.validated + ' dossier(s) sans signal validé(s).');
      await this.reload();
    });
  }
  protected bulkFollowUp() {
    const rows = this.selectedRows();
    return this.run(async () => {
      for (const r of rows) await firstValueFrom(this.http.post(this.url(r, '/status'), { status: 'FOLLOW_UP', reason: 'Classé en suivi (lot)' }));
      this.notice.set(rows.length + ' dossier(s) classé(s) en suivi.');
      this.selection.set(new Set());
      await this.reload();
    });
  }
  protected bulkAssign() {
    const rows = this.selectedRows();
    return this.run(async () => {
      for (const r of rows) await firstValueFrom(this.http.put(this.url(r, '/assignee'), { assignee: this.me() }));
      this.notice.set(rows.length + ' dossier(s) assigné(s) à vous.');
      this.selection.set(new Set());
      await this.reload();
    });
  }
  protected decide(r: HealthBoardRow, status: Decision) {
    return this.run(async () => {
      await firstValueFrom(this.http.post(this.url(r, '/status'), { status, reason: status === 'VALIDATED' ? 'Validé' : 'Classé en suivi' }));
      await this.refreshOpen();
    }, status === 'VALIDATED' ? 'Dossier validé.' : 'Dossier classé en suivi.');
  }
  protected assign(r: HealthBoardRow, assignee: string) {
    return this.run(async () => {
      await firstValueFrom(this.http.put(this.url(r, '/assignee'), { assignee: assignee || null }));
      await this.refreshOpen();
    });
  }
  protected toggleGroup(r: HealthBoardRow, id: number) {
    const ids = r.groupIds.includes(id) ? r.groupIds.filter((x) => x !== id) : [...r.groupIds, id];
    return this.run(async () => {
      await firstValueFrom(this.http.put(this.url(r, '/groups'), { groupIds: ids }));
      await this.refreshOpen();
    });
  }
  protected createGroup() {
    const name = this.groupName_().trim();
    return this.run(async () => {
      await firstValueFrom(this.http.post('/api/family-health/groups', { name }));
      this.newGroup.set(false);
      this.groupName_.set('');
      await this.reload();
    }, 'Groupe créé.');
  }
  protected addNote(r: HealthBoardRow) {
    return this.run(async () => {
      await firstValueFrom(this.http.post(this.url(r, '/notes'), { body: this.noteText().trim() }));
      this.noteText.set('');
      await this.refreshOpen();
    });
  }
  protected sendInfo(r: HealthBoardRow) {
    return this.run(async () => {
      await firstValueFrom(this.http.post(this.url(r, '/requests'), { question: this.reqText().trim(), kind: this.reqKind() }));
      this.askInfo.set(false);
      this.reqText.set('');
      await this.refreshOpen();
    }, 'Demande enregistrée.');
  }

  private async loadNotes(r: HealthBoardRow) {
    this.notes.set(await firstValueFrom(this.http.get<Note[]>(this.url(r, '/notes'))).catch(() => []));
  }
  private async loadJournal(r: HealthBoardRow) {
    this.journal.set(await firstValueFrom(this.http.get<JournalEntry[]>(this.url(r, '/journal'))).catch(() => []));
  }
  private async loadRequests(r: HealthBoardRow) {
    this.requests.set(await firstValueFrom(this.http.get<InfoRequest[]>(this.url(r, '/requests'))).catch(() => []));
  }
  private revokePdf() {
    if (this.pdfRaw) URL.revokeObjectURL(this.pdfRaw);
    this.pdfRaw = null;
    this.pdfUrl.set(null);
  }
  protected setTab(t: Tab) {
    this.tab.set(t);
  }
  protected async open(r: HealthBoardRow) {
    const k = rowKey(r);
    this.selectedKey.set(k);
    this.tab.set('preview');
    this.detail.set(null);
    this.notes.set([]);
    this.journal.set([]);
    this.requests.set([]);
    this.revokePdf();
    this.loadingDetail.set(true);
    try {
      const [d] = await Promise.all([
        firstValueFrom(this.http.get<Detail>(this.url(r))),
        this.loadNotes(r), this.loadJournal(r), this.loadRequests(r),
      ]);
      if (this.selectedKey() !== k) return;
      this.detail.set(d);
      const blob = await firstValueFrom(this.http.get(this.url(r, '/pdf'), { responseType: 'blob' })).catch(() => null);
      if (blob && this.selectedKey() === k) {
        this.pdfRaw = URL.createObjectURL(blob);
        this.pdfUrl.set(this.sanitizer.bypassSecurityTrustResourceUrl(this.pdfRaw));
      }
    } catch {
      this.error.set('Dossier non accessible.');
    } finally {
      this.loadingDetail.set(false);
    }
  }
  protected close() {
    this.selectedKey.set(null);
    this.revokePdf();
    this.detail.set(null);
  }
  protected step(delta: 1 | -1) {
    const n = neighbour(this.filtered(), this.selectedKey(), delta);
    if (n) void this.open(n);
  }

  @HostListener('document:keydown', ['$event'])
  protected onKey(e: KeyboardEvent) {
    if (this.view() !== 'queue' || e.ctrlKey || e.metaKey || e.altKey || this.askInfo() || this.newGroup()) return;
    const t = e.target as HTMLElement | null;
    if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
    const r = this.selectedRow();
    if (!r || this.busy()) return;
    const k = e.key.toLowerCase();
    if (k === 'v' && r.attested) void this.decide(r, 'VALIDATED').then(() => this.step(1));
    else if (k === 's') void this.decide(r, 'FOLLOW_UP');
    else if (k === 'i') this.askInfo.set(true);
  }

  protected async download() {
    const r = this.selectedRow();
    if (!r) return;
    try {
      const blob = await firstValueFrom(this.http.get(this.url(r, '/pdf'), { responseType: 'blob' }));
      const url = URL.createObjectURL(blob),
        a = document.createElement('a');
      a.href = url;
      a.download = 'fiche-sanitaire.pdf';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      this.error.set('Téléchargement indisponible.');
    }
  }
}
