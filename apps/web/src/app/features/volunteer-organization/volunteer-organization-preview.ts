import { Component } from '@angular/core';
import type { VolunteerOrganizationEntry } from '../../models/models';
import { VolunteerOrganizationComponent } from './volunteer-organization';

const fixture = (
  id: number,
  parentTeamId: number | null,
  organizationKind: VolunteerOrganizationEntry['organizationKind'],
  name: string,
  fields: Partial<VolunteerOrganizationEntry> = {},
): VolunteerOrganizationEntry => ({
  id,
  parentTeamId,
  organizationKind,
  name,
  description: null,
  usefulInfo: null,
  preparation: [],
  dayOfPeople: [],
  dayOfUnassignedCount: null,
  lists: [],
  ...fields,
});

@Component({
  standalone: true,
  imports: [VolunteerOrganizationComponent],
  template: `
    <main class="fixture">
      <aside aria-label="État de la recette">
        <strong>Recette fictive, sans envoi de mail</strong>
        <p>
          Teste la recherche, l'organigramme et les fiches Logistique, Transport et Accueil direct.
          Cette page ne lit aucun compte ni bénévole réel. Elle ne crée pas de liste et n'est pas
          connectée à Mailman.
        </p>
      </aside>
      <app-volunteer-organization [entries]="entries" />
    </main>
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .fixture {
        max-inline-size: 80rem;
        padding: 1.25rem;
        margin-inline: auto;
      }
      aside {
        padding: 1rem;
        background: var(--tui-background-neutral-1);
        border-radius: 0.75rem;
        margin-block-end: 1rem;
      }
      aside p {
        margin-block: 0.35rem 0;
      }
    `,
  ],
})
export class VolunteerOrganizationPreview {
  protected readonly entries = [
    fixture(1, null, 'COPIL', 'COPIL fictif'),
    fixture(2, 1, 'COMMISSION', 'Logistique', {
      description: 'Prépare les accès et les déplacements du rassemblement.',
      preparation: [{ name: 'Référente fictive Logistique', alsoInParent: false }],
      lists: [
        { kind: 'responsables', state: 'inactive' },
        { kind: 'commissions', state: 'inactive' },
        { kind: 'benevoles', state: 'inactive' },
      ],
    }),
    fixture(3, 2, 'SUB_COMMISSION', 'Transport', {
      description: 'Coordonne les arrivées et les départs.',
      preparation: [{ name: 'Référent fictif Transport', alsoInParent: false }],
      dayOfPeople: ['Bénévole fictif sans équipe'],
      dayOfUnassignedCount: 1,
      lists: [
        { kind: 'responsables', state: 'inactive' },
        { kind: 'benevoles', state: 'inactive' },
      ],
    }),
    fixture(4, 3, 'TEAM', 'Accueil des cars', { dayOfPeople: ['Bénévole fictif des cars'] }),
    fixture(5, 2, 'TEAM', 'Accueil direct', {
      dayOfPeople: ['Bénévole fictif rattaché à Logistique'],
    }),
    fixture(6, 1, 'COMMISSION', 'Communication'),
    fixture(7, 1, 'COMMISSION', 'Animation'),
    fixture(8, 1, 'COMMISSION', 'Musique'),
    fixture(9, 1, 'COMMISSION', 'Animation Spi'),
    fixture(10, 1, 'COMMISSION', 'Lien externe'),
    fixture(11, 1, 'COMMISSION', 'Finances'),
  ];
}
