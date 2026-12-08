import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { SHARED_IMPORTS } from '../../shared/shared-imports';
import { RgpdApiService, RgpdConfig, RgpdDataCategory, RgpdDistributionResult } from './rgpd-api.service';
import { RGPD_CATEGORY_LABELS } from './rgpd.labels';

interface Treatment {
  title: string;
  icon: string;
  sensitive: boolean;
  purpose: string;
  legalBasis: string;
  retention: string;
  access: string;
}

/** Règle unique (décision d'Emmanuel) : tout est conservé jusqu'à 6 mois après l'événement. */
const RETENTION_RULE = "Jusqu'à 6 mois après l'événement, puis serveur décommissionné";

const TREATMENTS: readonly Treatment[] = [
  {
    title: 'Participants',
    icon: '@tui.users',
    sensitive: false,
    purpose: 'Inscriptions, repas, hébergement',
    legalBasis: 'Contrat / intérêt légitime',
    retention: RETENTION_RULE,
    access: 'Coordination, inscriptions',
  },
  {
    title: 'Santé',
    icon: '@tui.heart-pulse',
    sensitive: true,
    purpose: 'Sécurité, allergies, soins',
    legalBasis: 'Consentement explicite',
    retention: RETENTION_RULE,
    access: 'Équipe santé uniquement',
  },
  {
    title: 'Bénévoles',
    icon: '@tui.hand-helping',
    sensitive: false,
    purpose: 'Planning, affectations',
    legalBasis: 'Intérêt légitime',
    retention: RETENTION_RULE,
    access: 'Coordination, resp. équipes',
  },
  {
    title: "Familles d'accueil",
    icon: '@tui.house',
    sensitive: true,
    purpose: 'Hébergement des participants',
    legalBasis: 'Contrat',
    retention: RETENTION_RULE,
    access: 'Équipe hébergement',
  },
];

const MEASURES: readonly { label: string; active: boolean }[] = [
  { label: 'Journalisation de tous les accès', active: true },
  { label: 'Journaux conservés jusqu\'à 6 mois après l\'événement', active: true },
  { label: 'Rôles et droits par équipe', active: true },
  { label: "Export « droit d'accès » par personne", active: true },
  { label: 'Anonymisation des vues restauration', active: true },
  { label: "Mentions d'information à jour", active: false },
  { label: 'Revue des droits trimestrielle', active: false },
];

interface MatrixRow {
  role: string;
  participants: boolean;
  sante: boolean;
  benevoles: boolean;
  familles: boolean;
}

const ACCESS_MATRIX: readonly MatrixRow[] = [
  { role: 'Coordination', participants: true, sante: true, benevoles: true, familles: true },
  { role: 'Équipe santé', participants: false, sante: true, benevoles: false, familles: false },
  { role: 'Inscriptions', participants: true, sante: false, benevoles: false, familles: false },
  { role: 'Hébergement', participants: false, sante: false, benevoles: false, familles: true },
];

const DONUT_COLORS: Record<RgpdDataCategory, string> = {
  SANTE: '#d52f57',
  BENEVOLES: '#f5a623',
  FAMILLES_ACCUEIL: '#8f6fc9',
  PARTICIPANTS: '#5b8dd9',
  AUTRE: '#c5c5cd',
};

@Component({
  selector: 'app-rgpd-registre-tab',
  standalone: true,
  imports: [...SHARED_IMPORTS],
  templateUrl: './rgpd-registre.tab.html',
  styleUrls: ['./rgpd.tab.scss'],
})
export class RgpdRegistreTab implements OnInit {
  private readonly api = inject(RgpdApiService);

  readonly treatments = TREATMENTS;
  readonly measures = MEASURES;
  readonly accessMatrix = ACCESS_MATRIX;
  readonly categoryLabels = RGPD_CATEGORY_LABELS;

  readonly config = signal<RgpdConfig | null>(null);
  readonly distribution = signal<RgpdDistributionResult | null>(null);

  readonly donutStyle = computed(() => {
    const rows = (this.distribution()?.byCategory ?? []).filter((row) => row.category !== 'AUTRE');
    const total = rows.reduce((sum, row) => sum + row.count, 0);
    if (total === 0) return 'background: var(--tui-border-normal, #ececf1);';
    let cursor = 0;
    const parts: string[] = [];
    for (const row of rows) {
      const start = (cursor / total) * 100;
      cursor += row.count;
      const end = (cursor / total) * 100;
      parts.push(`${DONUT_COLORS[row.category]} ${start}% ${end}%`);
    }
    return `background: conic-gradient(${parts.join(', ')});`;
  });

  readonly donutTotal = computed(() =>
    (this.distribution()?.byCategory ?? [])
      .filter((row) => row.category !== 'AUTRE')
      .reduce((sum, row) => sum + row.count, 0),
  );

  readonly donutKeys = computed(() =>
    (this.distribution()?.byCategory ?? [])
      .filter((row) => row.category !== 'AUTRE')
      .map((row) => ({
        label: this.categoryLabels[row.category],
        count: row.count,
        color: DONUT_COLORS[row.category],
      })),
  );

  ngOnInit(): void {
    this.api.config().subscribe({
      next: (config) => this.config.set(config),
      error: () => this.config.set(null),
    });
    this.api.distribution().subscribe({
      next: (distribution) => this.distribution.set(distribution),
      error: () => this.distribution.set(null),
    });
  }
}
