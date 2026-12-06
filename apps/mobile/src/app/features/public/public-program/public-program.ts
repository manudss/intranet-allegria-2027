import { Component, computed, inject, signal } from '@angular/core';
import { LoadingSkeletonComponent } from '../../../shared/loading-skeleton.component';
import { catchError, of } from 'rxjs';
import {
  PublicProgramDay,
  PublicTrajet,
  StaticContentService,
} from '../../../services/static-content.service';
import { dayLabel, defaultDay, eventDays } from '../../../core/event-dates';

@Component({
  selector: 'app-public-program',
  standalone: true,
  imports: [LoadingSkeletonComponent],
  templateUrl: './public-program.html',
  styleUrl: './public-program.scss',
})
export class PublicProgramComponent {
  private readonly content = inject(StaticContentService);

  readonly days = eventDays();
  readonly dayLabel = dayLabel;
  readonly selectedDay = signal(defaultDay());
  readonly day = signal<PublicProgramDay | null>(null);
  readonly loading = signal(true);
  readonly failed = signal(false);

  readonly sequences = computed(() =>
    [...(this.day()?.sequences ?? [])].sort((a, b) => a.startTime.localeCompare(b.startTime)),
  );

  trajetDistanceLabel(trajet: PublicTrajet): string {
    return trajet.distanceM != null
      ? `${(trajet.distanceM / 1000).toFixed(1).replace('.', ',')} km`
      : '—';
  }

  trajetDurationLabel(trajet: PublicTrajet): string {
    if (trajet.durationMinutes == null) return '—';
    const hours = Math.floor(trajet.durationMinutes / 60);
    const minutes = trajet.durationMinutes % 60;
    return hours > 0 ? `${hours} h ${String(minutes).padStart(2, '0')}` : `${minutes} min`;
  }

  constructor() {
    this.loadDay(this.selectedDay());
  }

  selectDay(day: string) {
    if (day === this.selectedDay()) return;
    this.selectedDay.set(day);
    this.loadDay(day);
  }

  private loadDay(date: string) {
    this.loading.set(true);
    this.failed.set(false);
    this.content
      .getPublicProgramDay(date)
      .pipe(
        catchError(() => {
          this.failed.set(true);
          return of(null);
        }),
      )
      .subscribe((day) => {
        this.day.set(day);
        this.loading.set(false);
      });
  }
}
