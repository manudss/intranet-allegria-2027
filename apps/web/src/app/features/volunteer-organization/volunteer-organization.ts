import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import type { VolunteerOrganizationEntry, VolunteerOrganizationList } from '../../models/models';
import { TuiButton, TuiInput, TuiLabel } from '@taiga-ui/core';
import { TuiBadge } from '@taiga-ui/kit';
import { PageLayoutComponent } from '../../shared/ui-components';
import { LoadingSkeletonComponent } from '../../shared/loading-skeleton.component';
import {
  organizationPath,
  organizationTree,
  searchKey,
  visibleListAddress,
} from './organization-tree';

@Component({
  selector: 'app-volunteer-organization',
  standalone: true,
  imports: [
    NgTemplateOutlet,
    PageLayoutComponent,
    LoadingSkeletonComponent,
    TuiButton,
    TuiLabel,
    TuiBadge,
    ...TuiInput,
  ],
  templateUrl: './volunteer-organization.html',
  styleUrl: './volunteer-organization.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VolunteerOrganizationComponent {
  /** Data already scoped to the viewer by the authorized server endpoint. */
  readonly entries = input.required<readonly VolunteerOrganizationEntry[]>();
  readonly loading = input(false);
  readonly error = input(false);

  protected readonly query = signal('');
  protected readonly selectedId = signal<number | null>(null);
  protected readonly mobileBranchesOpen = signal(true);
  protected readonly copyFeedback = signal('');
  protected readonly tree = computed(() => {
    try {
      return organizationTree(this.entries());
    } catch {
      return null;
    }
  });
  protected readonly selected = computed(() => {
    const tree = this.tree();
    const id = this.selectedId();
    return (id === null ? null : tree?.valid.get(id)) ?? tree?.root ?? null;
  });
  protected readonly path = computed(() => {
    const selected = this.selected();
    const tree = this.tree();
    return selected && tree ? organizationPath(selected, tree.valid) : [];
  });
  protected readonly commissions = computed(() => {
    const tree = this.tree();
    return tree?.root ? (tree.children.get(tree.root.id) ?? []) : [];
  });
  protected readonly commission = computed(() =>
    this.path().find((step) => step.organizationKind === 'COMMISSION'),
  );
  protected readonly sousCommissions = computed(() => {
    const commission = this.commission();
    return commission
      ? (this.tree()?.children.get(commission.id) ?? []).filter(
          (entry) => entry.organizationKind === 'SUB_COMMISSION',
        )
      : [];
  });
  protected readonly dayOfSections = computed(() => {
    const selected = this.selected();
    const tree = this.tree();
    if (!selected || !tree) return [];
    const sections =
      selected.organizationKind === 'SUB_COMMISSION'
        ? [selected]
        : selected.organizationKind === 'COMMISSION'
          ? [selected, ...this.sousCommissions()]
          : [];
    return sections
      .map((section) => ({
        section,
        teams: (tree.children.get(section.id) ?? []).filter(
          (entry) => entry.organizationKind === 'TEAM',
        ),
      }))
      .filter(
        ({ section, teams }) =>
          selected.organizationKind === 'SUB_COMMISSION' ||
          teams.length > 0 ||
          (section.dayOfUnassignedCount ?? 0) > 0 ||
          (section.dayOfPeople?.length ?? 0) > 0,
      );
  });
  protected readonly results = computed(() => {
    const query = searchKey(this.query());
    return query && this.tree()
      ? [...(this.tree()?.valid.values() ?? [])].filter((entry) =>
          searchKey(entry.name).includes(query),
        )
      : [];
  });
  protected listTitle(list: VolunteerOrganizationList, entry: VolunteerOrganizationEntry) {
    const instance = entry.organizationKind === 'SUB_COMMISSION' ? 'sous-commission' : 'commission';
    switch (list.kind) {
      case 'responsables':
        return `Responsables de la ${instance}`;
      case 'commissions':
        return 'Commissions et sous-commissions';
      case 'benevoles':
        return `Tous les bénévoles de la ${instance}`;
      case 'other':
        return list.label;
    }
  }

  protected readonly addressForList = visibleListAddress;
  protected readonly labels = {
    COPIL: 'Pilotage',
    COMMISSION: 'Commission',
    SUB_COMMISSION: 'Sous-commission',
    TEAM: 'Équipe Jour J',
  } as const;

  protected select(entry: VolunteerOrganizationEntry, closeMobile = true) {
    this.selectedId.set(entry.id);
    if (closeMobile) this.mobileBranchesOpen.set(false);
    this.query.set('');
    this.copyFeedback.set('');
  }

  protected toggleMobileBranches() {
    this.mobileBranchesOpen.update((value) => !value);
  }

  protected async copyAddress(address: string) {
    try {
      await navigator.clipboard.writeText(address);
      this.copyFeedback.set('Adresse copiée.');
    } catch {
      this.copyFeedback.set('Copie indisponible. Sélectionnez l’adresse pour la copier.');
    }
  }
}
