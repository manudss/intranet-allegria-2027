import { Component, computed, inject, signal } from '@angular/core';
import { LoadingSkeletonComponent } from '../../shared/loading-skeleton.component';
import { catchError, of } from 'rxjs';
import { ProgramApiService, TrajetsApiService } from '../../services/api.services';
import {
  ProgramDay,
  ProgramSequence,
  ProgramSequenceStatus,
  ProgramSequenceTrack,
  TrajetItem,
} from '../../models/models';
import { dayLabel, defaultDay, eventDays } from '../../core/event-dates';
import { TrajetMapComponent } from '../../shared/trajet-map.component';

@Component({
  selector: 'app-program',
  standalone: true,
  imports: [LoadingSkeletonComponent, TrajetMapComponent],
  templateUrl: './program.html',
  styleUrl: './program.scss',
})
export class ProgramComponent {
  private readonly programApi = inject(ProgramApiService);
  private readonly trajetsApi = inject(TrajetsApiService);

  readonly days = eventDays();
  readonly dayLabel = dayLabel;
  readonly status = ProgramSequenceStatus;

  readonly selectedDay = signal(defaultDay());
  readonly day = signal<ProgramDay | null>(null);
  readonly changeCount = signal(0);
  readonly loading = signal(true);
  readonly failed = signal(false);
  readonly locationFilter = signal<string | null>(null);
  readonly trajets = signal<Record<number, TrajetItem>>({});
  /** Cartes dont la carte du trajet est dépliée (Leaflet initialisé à la demande). */
  readonly mapOpen = signal<Set<number>>(new Set());
  readonly trackFilter = signal<'ALL' | ProgramSequenceTrack>('ALL');
  readonly trackOptions: { value: 'ALL' | ProgramSequenceTrack; label: string }[] = [
    { value: 'ALL', label: 'Tous' },
    { value: ProgramSequenceTrack.TA, label: 'TA' },
    { value: ProgramSequenceTrack.ES, label: 'ES' },
    { value: ProgramSequenceTrack.COMMON, label: 'Communs' },
  ];

  /** Couleurs de branche, identiques à l'impression des badges. */
  trackColor(track: ProgramSequenceTrack): string {
    if (track === ProgramSequenceTrack.TA) return '#fe0002';
    if (track === ProgramSequenceTrack.ES) return '#00b2b2';
    return '#6b5f52';
  }

  /** Logos de branche ; les temps communs portent les deux. */
  trackLogos(track: ProgramSequenceTrack): string[] {
    if (track === ProgramSequenceTrack.TA) return ['/assets/branches/ta.jpg'];
    if (track === ProgramSequenceTrack.ES) return ['/assets/branches/es.jpg'];
    return ['/assets/branches/ta.jpg', '/assets/branches/es.jpg'];
  }

  setTrackFilter(value: 'ALL' | ProgramSequenceTrack) {
    this.trackFilter.set(value);
  }

  readonly locations = computed<string[]>(() => {
    const all = (this.day()?.sequences ?? []).map((s) => s.location);
    return [...new Set(all)].sort((a, b) => a.localeCompare(b, 'fr'));
  });

  readonly sequences = computed<ProgramSequence[]>(() => {
    const filter = this.locationFilter();
    const track = this.trackFilter();
    return [...(this.day()?.sequences ?? [])]
      .filter((s) => !filter || s.location === filter)
      .filter((s) => track === 'ALL' || (s.track ?? ProgramSequenceTrack.COMMON) === track)
      .sort((a, b) => a.startTime.localeCompare(b.startTime));
  });

  constructor() {
    this.loadDay(this.selectedDay());
  }

  selectDay(day: string) {
    if (day === this.selectedDay()) return;
    this.selectedDay.set(day);
    this.locationFilter.set(null);
    this.loadDay(day);
  }

  toggleLocation(location: string) {
    this.locationFilter.update((current) => (current === location ? null : location));
  }

  trajetOf(sequence: ProgramSequence): TrajetItem | null {
    const id = sequence.trajetId;
    return id ? (this.trajets()[id] ?? null) : null;
  }

  trajetDistanceLabel(trajet: TrajetItem): string {
    return trajet.distanceM != null
      ? `${(trajet.distanceM / 1000).toFixed(1).replace('.', ',')} km`
      : '—';
  }

  trajetDurationLabel(trajet: TrajetItem): string {
    if (trajet.durationMinutes == null) return '—';
    const hours = Math.floor(trajet.durationMinutes / 60);
    const minutes = trajet.durationMinutes % 60;
    return hours > 0 ? `${hours} h ${String(minutes).padStart(2, '0')}` : `${minutes} min`;
  }

  toggleTrajetMap(sequence: ProgramSequence, open: boolean): void {
    const id = sequence.id;
    this.mapOpen.update((current) => {
      const next = new Set(current);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  hasTrajetMapOpen(sequence: ProgramSequence): boolean {
    return this.mapOpen().has(sequence.id);
  }

  private loadLinkedTrajets(sequences: ProgramSequence[]): void {
    const known = this.trajets();
    for (const sequence of sequences) {
      const trajetId = sequence.trajetId;
      if (!trajetId || known[trajetId]) continue;
      this.trajetsApi.getTrajet(trajetId).subscribe({
        next: (trajet) => this.trajets.update((current) => ({ ...current, [trajetId]: trajet })),
        error: () => {
          /* le créneau reste lisible sans le détail du trajet */
        },
      });
    }
  }

  private loadDay(date: string) {
    this.loading.set(true);
    this.failed.set(false);
    this.programApi
      .getDay(date)
      .pipe(
        catchError(() => {
          this.failed.set(true);
          return of(null);
        }),
      )
      .subscribe((day) => {
        this.day.set(day);
        this.loading.set(false);
        if (day) this.loadLinkedTrajets(day.sequences);
      });
    this.programApi
      .getChangeLog(date)
      .pipe(catchError(() => of([])))
      .subscribe((entries) => this.changeCount.set(entries.length));
  }
}
