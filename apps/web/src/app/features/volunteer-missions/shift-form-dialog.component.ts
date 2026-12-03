import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { form, required, submit } from '@angular/forms/signals';
import { type TuiDialogContext } from '@taiga-ui/core';
import { injectContext } from '@taiga-ui/polymorpheus';
import {
  VolunteerMission,
  VolunteerShift,
  VolunteerShiftPayload,
  VolunteerShiftStatus,
} from '../../models/models';
import { VolunteerMissionsApiService } from '../../services/api.services';
import { ConfirmDialogService } from '../../shared/confirm-dialog.service';
import { ALLEGRIA_2027_EVENT_DATES } from '../../shared/event-date-selector/event-date.config';
import { EventDateSelectorComponent } from '../../shared/event-date-selector/event-date-selector.component';
import { MarkdownEditorComponent } from '../../shared/rich-text/markdown-editor.component';
import { withLocationConfirm } from '../../shared/location-confirm';
import { PlaceSelectComponent, PlaceSelection } from '../../shared/place-select/place-select.component';
import { SHARED_IMPORTS } from '../../shared/shared-imports';

export interface ShiftFormDialogData {
  readonly mission: VolunteerMission;
  /** Créneau à modifier, ou null pour un ajout. */
  readonly shift: VolunteerShift | null;
}

const shiftDraft = (): VolunteerShiftPayload => ({
  startAt: '',
  endAt: '',
  location: '',
  capacity: null,
  status: VolunteerShiftStatus.TODO,
  isOptional: false,
  notes: '',
});

function toLocalDateTime(isoDate: string): string {
  const date = new Date(isoDate);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${year}-${month}-${day}T${hours}:${minutes}`;
}

/**
 * Dialogue « Ajouter / modifier un créneau ». La boîte reste ouverte tant que l'enregistrement
 * n'a pas abouti : elle ne se ferme qu'en cas de succès (y compris après confirmation 409).
 */
@Component({
  selector: 'app-shift-form-dialog',
  standalone: true,
  imports: [...SHARED_IMPORTS, PlaceSelectComponent, EventDateSelectorComponent, MarkdownEditorComponent],
  templateUrl: './shift-form-dialog.html',
  styleUrls: ['../../shared/crud.scss'],
})
export class ShiftFormDialogComponent {
  protected readonly context = injectContext<TuiDialogContext<boolean, ShiftFormDialogData>>();
  private readonly missionsApi = inject(VolunteerMissionsApiService);
  private readonly confirmDialog = inject(ConfirmDialogService);

  protected readonly eventDateConfig = ALLEGRIA_2027_EVENT_DATES;
  protected readonly editing = this.context.data.shift !== null;
  protected readonly saving = signal(false);

  protected readonly model = signal<VolunteerShiftPayload>(
    this.context.data.shift
      ? {
          startAt: toLocalDateTime(this.context.data.shift.startAt),
          endAt: toLocalDateTime(this.context.data.shift.endAt),
          location: this.context.data.shift.location || '',
          placeId: this.context.data.shift.placeId ?? null,
          roomId: this.context.data.shift.roomId ?? null,
          capacity: this.context.data.shift.capacity,
          status: this.context.data.shift.status,
          isOptional: this.context.data.shift.isOptional,
          notes: this.context.data.shift.notes || '',
        }
      : shiftDraft(),
  );

  protected setNotes(value: string): void {
    this.model.update((m) => ({ ...m, notes: value }));
  }

  protected readonly shiftForm = form(this.model, (path) => {
    required(path.startAt);
    required(path.endAt);
  });

  setPlace(sel: PlaceSelection): void {
    this.model.update((m) => ({ ...m, placeId: sel.placeId, roomId: sel.roomId }));
  }

  /** Renvoyé pour les tests : se résout quand la validation + l'envoi sont terminés. */
  save(): Promise<boolean> {
    return submit(this.shiftForm, async () => {
      const payload = this.normalizePayload(this.model());
      const { mission, shift } = this.context.data;
      const send = (confirm: boolean) => {
        const body = confirm ? { ...payload, confirmReplaceLocation: true } : payload;
        return shift
          ? this.missionsApi.updateShift(mission.id, shift.id, body)
          : this.missionsApi.createShift(mission.id, body);
      };
      this.saving.set(true);
      withLocationConfirm(this.confirmDialog, send, (saved) => {
        this.saving.set(false);
        this.context.completeWith(true);
      });
    });
  }

  cancel(): void {
    this.context.$implicit.complete();
  }

  private normalizePayload(payload: VolunteerShiftPayload): VolunteerShiftPayload {
    return {
      ...payload,
      startAt: new Date(payload.startAt).toISOString(),
      endAt: new Date(payload.endAt).toISOString(),
      location: payload.location?.trim() || null,
      notes: payload.notes?.trim() || null,
      capacity:
        payload.capacity == null || payload.capacity === ('' as never)
          ? null
          : Number(payload.capacity),
    };
  }
}
