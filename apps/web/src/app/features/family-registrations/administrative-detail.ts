import { Component, input } from '@angular/core';
import { DatePipe } from '@angular/common';
import { DIOCESES } from '@mej-allegria/shared';
import type { YouthAdministrativeSnapshot, FamilyContact } from '@mej-allegria/shared';
@Component({
  selector: 'app-family-administrative-detail',
  imports: [DatePipe],
  template: `
    <div class="summary" aria-label="Résumé du dossier">
      <div><span class="k">Naissance</span><strong>{{ birthDate(youth().identity.dateOfBirth) || 'Non renseignée' }}</strong></div>
      <div><span class="k">Tranche</span><strong>{{ youth().identity.mejAgeGroup || '·' }}</strong></div>
      <div><span class="k">Participation</span><strong>{{ label(youth().logistics.presence) }}</strong></div>
      <div><span class="k">Envoi</span><strong>{{ (youth().submittedAt | date: 'dd/MM/yyyy HH:mm' : 'Europe/Paris') || 'Non envoyé' }}</strong></div>
    </div>
    <section class="card">
      <h3><span aria-hidden="true">🧒</span> Identité et participation</h3>
      <dl>
        @for (item of identityRows(); track item[0]) {
          <div class="row" [class.empty]="!item[1]"><dt>{{ item[0] }}</dt><dd>{{ item[1] || 'Non renseigné' }}</dd></div>
        }
      </dl>
    </section>
    <section class="card">
      <h3><span aria-hidden="true">👪</span> Responsable et contacts</h3>
      <p class="note">{{ contactNotice() }}</p>
      <dl>
        @for (item of contactRows(); track item[0]) {
          <div class="row" [class.empty]="!item[1]">
            <dt>{{ item[0] }}</dt>
            <dd>
              @if (item[1] && item[0].startsWith('Téléphone')) { <a [href]="'tel:' + item[1]">{{ item[1] }}</a> }
              @else if (item[1] && item[0].startsWith('E-mail')) { <a [href]="'mailto:' + item[1]">{{ item[1] }}</a> }
              @else { {{ item[1] || 'Non renseigné' }} }
            </dd>
          </div>
        }
      </dl>
    </section>
    <section class="card">
      <h3><span aria-hidden="true">🏕️</span> Organisation du séjour</h3>
      <dl>
        @for (item of logisticsRows(); track item[0]) {
          <div class="row" [class.empty]="!item[1]"><dt>{{ item[0] }}</dt><dd>{{ item[1] || 'Non renseigné' }}</dd></div>
        }
        <div class="row">
          <dt>Envoi du dossier</dt>
          <dd>{{ (youth().submittedAt | date: 'dd/MM/yyyy HH:mm' : 'Europe/Paris') || 'Non envoyé' }}</dd>
        </div>
        <div class="row">
          <dt>Fiche sanitaire papier</dt>
          <dd>
            <span class="chip" [attr.data-tone]="youth().paperHealth === 'RECEIVED' ? 'ok' : 'warn'">{{ youth().paperHealth === 'RECEIVED' ? 'Reçue' : 'Remise confidentielle à organiser' }}</span>
          </dd>
        </div>
      </dl>
    </section>
    <section class="card">
      <h3><span aria-hidden="true">✍️</span> Attestations simples</h3>
      <p class="note">Ces attestations ne sont pas des signatures avancées ou qualifiées.</p>
      @for (a of youth().signatures; track $index) {
        <article class="attestation">
          <header>
            <strong>{{ a.templateId }}</strong>
            <span class="muted">version {{ a.version }}</span>
            <span class="chip" [attr.data-tone]="a.withdrawnAt ? 'danger' : 'ok'">{{ a.withdrawnAt ? 'Retirée / à renouveler' : 'Active' }}</span>
          </header>
          <dl>
            <div class="row"><dt>Signataire</dt><dd>{{ a.signerName }}</dd></div>
            <div class="row"><dt>Qualité</dt><dd>{{ label(a.capacity) }}</dd></div>
            <div class="row"><dt>Date</dt><dd>{{ a.signedAt | date: 'dd/MM/yyyy HH:mm' : 'Europe/Paris' }}</dd></div>
            @if (a.withdrawnAt) {
              <div class="row"><dt>Retirée depuis</dt><dd>{{ a.withdrawnAt | date: 'dd/MM/yyyy HH:mm' : 'Europe/Paris' }}</dd></div>
            }
            <div class="row"><dt>Empreinte du contenu</dt><dd class="digest" [title]="a.digest">{{ a.digest.slice(0, 16) }}…</dd></div>
          </dl>
        </article>
      } @empty {
        <p class="muted">Aucune attestation.</p>
      }
    </section>
  `,
  styles: [
    `
      :host { display: grid; gap: 0.9rem; }
      .summary { display: grid; grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr)); gap: 0.6rem; }
      .summary div { padding: 0.6rem 0.8rem; border-radius: 12px; background: var(--tui-background-neutral-1, #f3eff5); display: grid; gap: 0.15rem; }
      .k { font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--allegria-muted, #6b6272); }
      .card { border: 1px solid var(--tui-border-normal, #e2dce6); border-radius: 14px; padding: 0.8rem 1rem; background: var(--tui-background-base, #fff); }
      h3 { margin: 0 0 0.5rem; font-size: 1rem; display: flex; gap: 0.5rem; align-items: center; }
      .note, .muted { margin: 0 0 0.5rem; font-size: 0.82rem; color: var(--allegria-muted, #6b6272); }
      dl { margin: 0; display: grid; }
      .row { display: grid; grid-template-columns: minmax(8rem, 11rem) 1fr; gap: 0.75rem; padding: 0.4rem 0; border-top: 1px solid var(--tui-border-normal, #f0ecf1); }
      .row:first-child { border-top: 0; }
      dt { font-size: 0.85rem; color: var(--allegria-muted, #6b6272); }
      dd { margin: 0; font-weight: 600; white-space: pre-wrap; overflow-wrap: anywhere; }
      .row.empty dd { font-weight: 400; font-style: italic; color: var(--allegria-muted, #8a8392); }
      .chip { display: inline-block; padding: 1px 10px; border-radius: 99px; font-size: 0.78rem; font-weight: 600; background: #e6e1e8; color: #2a2230; }
      .chip[data-tone='ok'] { background: #cdeedd; color: #0b3d25; }
      .chip[data-tone='warn'] { background: #ffe7b3; color: #3d2a00; }
      .chip[data-tone='danger'] { background: #ffc9d3; color: #5c0018; }
      .attestation { border: 1px solid var(--tui-border-normal, #e2dce6); border-radius: 10px; padding: 0.6rem 0.8rem; margin: 0.5rem 0; }
      .attestation header { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; margin-bottom: 0.3rem; }
      .digest { font-family: monospace; font-size: 0.8rem; font-weight: 400; }
      a { color: #8f1838; text-underline-offset: 0.15em; }
      @media (max-width: 520px) { .row { grid-template-columns: 1fr; gap: 0; } }
    `,
  ],
})
export class FamilyAdministrativeDetail {
  readonly youth = input.required<YouthAdministrativeSnapshot>();
  readonly contact = input.required<FamilyContact>();
  readonly email = input('');
  readonly contactNotice = input('');
  label(value: string) {
    return (
      (
        {
          FEMALE: 'Féminin',
          MALE: 'Masculin',
          OTHER: 'Autre',
          UNDISCLOSED: 'Non communiqué',
          LEGAL: 'Représentant légal',
          SELF_ADULT: 'Jeune majeur pour lui-même',
          FULL: 'Séjour complet',
          PARTIAL: 'Présence partielle',
        } as Record<string, string>
      )[value] || value
    );
  }
  diocese() {
    const i = this.youth().identity;
    return i.dioceseId === 'UNKNOWN'
      ? 'Je ne sais pas encore'
      : i.dioceseId === 'OTHER'
        ? 'Autre : ' + i.otherDiocese
        : DIOCESES.find((d) => d.id === i.dioceseId)?.name || i.dioceseId;
  }
  birthDate(value: string) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
    return match ? `${match[3]}/${match[2]}/${match[1]}` : value;
  }
  identityRows() {
    const i = this.youth().identity;
    return [
      ['Prénom', i.firstName],
      ['Nom', i.lastName],
      ['Naissance', this.birthDate(i.dateOfBirth)],
      ['Sexe', this.label(i.sex)],
      ['Tranche MEJ', i.mejAgeGroup],
      ['Diocèse ou juridiction', this.diocese()],
      ['Autre diocèse / pays', i.otherDiocese],
      ['Ville du jeune', i.city],
      ['Équipe / groupe MEJ', i.mejGroup],
      ['Qualité du responsable', this.label(i.legalCapacity)],
    ];
  }
  contactRows() {
    const c = this.contact();
    return [
      ['Responsable', c.name],
      ['Téléphone', c.phone],
      ['E-mail de l’espace', this.email()],
      ['Adresse', c.address],
      ['Code postal', c.postalCode],
      ['Ville du foyer', c.city],
      ['Contact d’urgence', c.emergencyName],
      ['Téléphone d’urgence', c.emergencyPhone],
    ];
  }
  logisticsRows() {
    const l = this.youth().logistics;
    return [
      ['Participation', this.label(l.presence)],
      ['Hébergement', l.accommodation],
      ['Notes administratives', l.notes],
    ];
  }
}
