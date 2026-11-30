import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { type TuiDialogContext } from '@taiga-ui/core';
import { TuiAutoColorPipe, TuiAvatar, TuiDataListWrapper, TuiSelect } from '@taiga-ui/kit';
import { injectContext } from '@taiga-ui/polymorpheus';
import { finalize } from 'rxjs';
import {
  Volunteer,
  VolunteerMission,
  VolunteerShift,
  VolunteerShiftAssignmentStatus,
  VolunteerSkillType,
} from '../../models/models';
import { VolunteerShiftAssignmentsApiService } from '../../services/api.services';
import { ConfirmDialogService } from '../../shared/confirm-dialog.service';
import { SHARED_IMPORTS } from '../../shared/shared-imports';

export interface AssignVolunteersDialogData {
  readonly mission: VolunteerMission;
  readonly shift: VolunteerShift;
  /** Appelé après chaque affectation réussie pour rafraîchir la page derrière la boîte. */
  readonly onChange: () => void;
}

/**
 * Dialogue « Affecter des bénévoles » : recherche (texte, compétence, tag, disponibilité) puis
 * affectation en provisoire ou confirmée. Reste ouvert pour enchaîner plusieurs affectations.
 */
@Component({
  selector: 'app-assign-volunteers-dialog',
  standalone: true,
  imports: [...SHARED_IMPORTS, FormsModule, TuiDataListWrapper, TuiSelect, TuiAvatar, TuiAutoColorPipe],
  templateUrl: './assign-volunteers-dialog.html',
  styleUrls: ['../../shared/crud.scss', '../volunteer-missions/volunteer-missions.scss'],
})
export class AssignVolunteersDialogComponent {
  protected readonly context = injectContext<TuiDialogContext<void, AssignVolunteersDialogData>>();
  private readonly assignmentsApi = inject(VolunteerShiftAssignmentsApiService);
  private readonly confirmDialog = inject(ConfirmDialogService);

  readonly VolunteerShiftAssignmentStatus = VolunteerShiftAssignmentStatus;
  readonly allSkills = Object.values(VolunteerSkillType);
  readonly skillFilterItems = ['', ...this.allSkills];

  protected readonly query = signal('');
  protected readonly skill = signal<VolunteerSkillType | null>(null);
  protected readonly tag = signal('');
  protected readonly availableOnly = signal(true);
  protected readonly searching = signal(false);
  protected readonly results = signal<{ volunteer: Volunteer; hasOverlap: boolean }[] | null>(null);
  /** Bénévoles déjà affectés depuis cette boîte (retour visuel immédiat). */
  protected readonly assignedIds = signal<ReadonlySet<number>>(new Set());

  protected readonly shift = this.context.data.shift;

  protected readonly counts = computed(() => {
    const shift = this.context.data.shift;
    return {
      active: (shift.activeAssignmentsCount ?? 0) + this.assignedIds().size,
      confirmed: shift.confirmedAssignmentsCount ?? 0,
      capacity: shift.capacity,
    };
  });

  stringifySkillFilter = (skill: VolunteerSkillType | ''): string => skill || 'Compétence';

  volunteerInitials(volunteer: Volunteer): string {
    return `${volunteer.lastName.charAt(0)}${volunteer.firstName.charAt(0)}`.toUpperCase();
  }

  search(): void {
    const shift = this.context.data.shift;
    this.searching.set(true);
    this.assignmentsApi
      .searchVolunteers({
        shiftId: shift.id,
        q: this.query() || undefined,
        skill: this.skill(),
        tag: this.tag() || undefined,
        availableOnly: this.availableOnly(),
      })
      .pipe(finalize(() => this.searching.set(false)))
      .subscribe((results) => this.results.set(results));
  }

  assign(volunteerId: number, status: VolunteerShiftAssignmentStatus, force = false): void {
    const { mission, shift, onChange } = this.context.data;
    this.assignmentsApi
      .create(mission.id, shift.id, { volunteerId, status, notes: '', force })
      .subscribe({
        next: () => {
          this.assignedIds.update((ids) => new Set(ids).add(volunteerId));
          onChange();
        },
        error: (error: HttpErrorResponse) => {
          if (error.status === 409 && error.error?.canForce) {
            this.confirmDialog
              .ask({
                title: 'Chevauchement détecté',
                message: "Forcer l'affectation malgré le chevauchement ?",
                yes: 'Forcer',
              })
              .subscribe((ok) => {
                if (ok) this.assign(volunteerId, status, true);
              });
          }
        },
      });
  }

  close(): void {
    this.context.$implicit.complete();
  }
}
