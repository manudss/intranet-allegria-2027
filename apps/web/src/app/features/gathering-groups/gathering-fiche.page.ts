import { BranchLogosComponent } from '../../shared/branch-logos.component';
import { PlaceCardComponent } from '../../shared/place-select/place-card.component';
import { PlaceSelectComponent, PlaceSelection } from '../../shared/place-select/place-select.component';
import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TuiIcon } from '@taiga-ui/core';
import { TuiAutoColorPipe, TuiAvatar } from '@taiga-ui/kit';
import { Subject, forkJoin, switchMap, takeUntil } from 'rxjs';
import { MyAccessService } from '../../core/my-access.service';
import { VolunteerTeamsApiService } from '../../services/api.services';
import { ConfirmDialogService } from '../../shared/confirm-dialog.service';
import { PersonPickerComponent, PersonSummary, personLabel } from '../../shared/person-picker.component';
import { SelectFieldComponent, SelectOption } from '../../shared/select-field.component';
import { SHARED_IMPORTS } from '../../shared/shared-imports';
import { GatheringGroupsApiService } from './gathering-groups.api';
import {
  CATEGORY_LABELS,
  GatheringSequenceRef,
  GATHERING_CATEGORIES,
  GatheringCategory,
  GatheringFiche,
  TRACK_COLORS,
  TRACK_LABELS,
} from './gathering-groups.models';

type Notice = { kind: 'error' | 'info'; text: string };

/**
 * Fiche d'un groupe de rassemblement : composition, personnes (prénoms seulement),
 * équipes bénévoles opérationnelles rattachées et responsables (périmètre).
 */
@Component({
  selector: 'app-gathering-fiche',
  standalone: true,
  imports: [BranchLogosComponent, ...SHARED_IMPORTS, PlaceSelectComponent, PlaceCardComponent, SelectFieldComponent, PersonPickerComponent, RouterLink, TuiIcon, TuiAvatar, TuiAutoColorPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './gathering-fiche.page.html',
  styleUrl: './gathering-fiche.page.scss',
})
export class GatheringFichePage implements OnInit, OnDestroy {
  private readonly api = inject(GatheringGroupsApiService);
  private readonly volunteerTeamsApi = inject(VolunteerTeamsApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly destroy$ = new Subject<void>();

  protected readonly categoryLabels = CATEGORY_LABELS;
  protected readonly trackColors = TRACK_COLORS;
  protected readonly trackLabels = TRACK_LABELS;
  private readonly myAccess = inject(MyAccessService);
  protected readonly canOpenTeams = () => this.myAccess.can('GATHERING_TEAMS', 'VIEW');
  protected readonly canEditTeams = () => this.myAccess.can('GATHERING_TEAMS', 'EDIT');
  protected readonly canOpenPeople = () => this.myAccess.can('PARTICIPANTS', 'VIEW');
  protected readonly canEditPeople = () => this.myAccess.can('PARTICIPANTS', 'EDIT');
  protected readonly canOpenAgenda = () => this.myAccess.can('AGENDA', 'VIEW');
  protected readonly canEditGroups = () => this.myAccess.can('GATHERING_GROUPS', 'EDIT');
  protected readonly categoryOptions: SelectOption<GatheringCategory>[] = GATHERING_CATEGORIES.map(
    (c) => ({ value: c, label: CATEGORY_LABELS[c] }),
  );

  protected readonly groupId = signal(0);
  protected readonly fiche = signal<GatheringFiche | null>(null);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly notice = signal<Notice | null>(null);

  // Édition des informations du groupe
  protected readonly editing = signal(false);
  protected readonly editName = signal('');
  protected readonly editCategory = signal<GatheringCategory | null>('MIXTE');
  protected readonly editCapacity = signal('');
  protected readonly editLocation = signal('');
  protected readonly editPlace = signal<PlaceSelection>({ placeId: null, roomId: null });
  protected readonly editNotes = signal('');

  // Équipes bénévoles opérationnelles
  protected readonly volunteerTeamOptions = signal<SelectOption<number>[]>([]);
  protected readonly volunteerTeamToAdd = signal<number | null>(null);

  // Créneaux de l'agenda liés (plusieurs-à-plusieurs, ajout et retrait indépendants)
  protected readonly allSequences = signal<GatheringSequenceRef[]>([]);
  protected readonly tab = signal<'resume' | 'creneaux' | 'equipes' | 'personnes' | 'responsables'>('resume');
  protected readonly sequenceSearch = signal('');
  /** Alertes du groupe regroupées par type : compactes, détail déroulable, rien de masqué. */
  protected readonly alertGroups = computed(() => {
    const f = this.fiche();
    if (!f) return [];
    const defs: { key: string; kind: string; label: string; severe: boolean; text: (a: any) => string }[] = [
      { key: 'o', kind: 'OVERFLOW', label: 'dépassement de capacité', severe: true, text: (a) => a.message },
      { key: 'f', kind: 'FULL', label: 'groupe complet', severe: false, text: (a) => a.message },
      { key: 'a', kind: 'ALMOST_FULL', label: 'groupe presque complet', severe: false, text: (a) => a.message },
      { key: 't', kind: 'TEAM_WITHOUT_TRACK', label: 'équipe(s) sans branche (TA ou ES)', severe: false, text: (a) => a.teamName },
      {
        key: 's',
        kind: 'SEQUENCE_OVERLAP',
        label: 'chevauchement(s) d\'horaire avec un autre groupe',
        severe: false,
        text: (a) =>
          a.sequenceTitle === a.otherSequenceTitle
            ? `${a.teamName} : même créneau « ${a.sequenceTitle} » dans le groupe « ${a.otherGroupName} »`
            : `${a.teamName} : « ${a.sequenceTitle} » chevauche « ${a.otherSequenceTitle} » (groupe « ${a.otherGroupName} »)`,
      },
    ];
    return defs
      .map((d) => ({ key: d.key, label: d.label, severe: d.severe, items: f.alerts.filter((a) => a.kind === d.kind).map(d.text) }))
      .filter((g) => g.items.length);
  });
  protected readonly addingSequence = signal(false);
  private sequencesLoaded = false;

  /** Charge les créneaux proposables à la demande (lecture réservée aux comptes ayant accès à l'agenda). */
  protected openAddSequence(): void {
    this.addingSequence.set(true);
    if (this.sequencesLoaded) return;
    this.sequencesLoaded = true;
    this.api.sequenceOptions().subscribe({
      next: (list) => this.allSequences.set(list),
      error: () => (this.sequencesLoaded = false),
    });
  }
  protected readonly linkedSequenceIds = computed(
    () => new Set((this.fiche()?.sequences ?? []).map((q) => q.id)),
  );
  protected readonly addableSequences = computed(() => {
    const q = this.sequenceSearch().trim().toLowerCase();
    return this.allSequences()
      .filter((x) => !this.linkedSequenceIds().has(x.id))
      .filter((x) => !q || `${x.title} ${x.eventDate} ${x.startTime} ${x.location ?? ''}`.toLowerCase().includes(q))
      .slice(0, 30);
  });

  // Responsables
  protected readonly managerToAdd = signal<PersonSummary | null>(null);

  protected readonly attachedVolunteerTeamIds = computed(
    () => new Set((this.fiche()?.volunteerTeams ?? []).map((v) => v.id)),
  );
  protected readonly addableVolunteerTeams = computed(() =>
    this.volunteerTeamOptions().filter((o) => !this.attachedVolunteerTeamIds().has(o.value)),
  );
  protected readonly personLabel = personLabel;

  /** Logos officiels des branches (TA, ES) et logo MEJ pour la branche commune. */
  protected readonly trackLogos: Record<string, string> = {
    TA: '/assets/branches/ta.jpg',
    ES: '/assets/branches/es.jpg',
    COMMON: '/assets/branches/mej.png',
  };

  /**
   * Avatar d'une personne. Pour les jeunes (mineurs), seul le prénom sert : deux premières lettres du
   * prénom, jamais l'initiale du nom de famille.
   */
  protected initialsOfFirstName(firstName: string): string {
    return (firstName.trim() || '?').slice(0, 2);
  }

  /** Avatar d'un adulte (animateur) : première lettre de chaque mot du nom affiché. */
  protected initialsOfName(displayName: string): string {
    const words = displayName.split(/\s+/).filter(Boolean);
    if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
    return (words[0] ?? '?').slice(0, 2).toUpperCase();
  }

  /** Deux lettres d'une équipe ou d'un créneau pour un avatar carré. */
  protected initialsOfLabel(label: string): string {
    return this.initialsOfName(label.replace(/[-–]+/g, ' '));
  }

  /** Créneaux triés comme un agenda : par jour puis par heure, regroupés par jour. */
  protected groupSequencesByDay(list: readonly GatheringSequenceRef[]): { date: string; items: GatheringSequenceRef[] }[] {
    const sorted = [...list].sort((a, b) =>
      `${a.eventDate}T${a.startTime}`.localeCompare(`${b.eventDate}T${b.startTime}`),
    );
    const days = new Map<string, GatheringSequenceRef[]>();
    for (const q of sorted) {
      const day = days.get(q.eventDate);
      if (day) {
        day.push(q);
      } else {
        days.set(q.eventDate, [q]);
      }
    }
    return [...days.entries()].map(([date, items]) => ({ date, items }));
  }

  ngOnInit(): void {
    this.myAccess.load();
    this.route.paramMap
      .pipe(
        switchMap((params) => {
          this.groupId.set(Number(params.get('id')) || 0);
          this.loading.set(true);
          return forkJoin([this.api.fiche(this.groupId()), this.volunteerTeamsApi.list()]);
        }),
        takeUntil(this.destroy$),
      )
      .subscribe({
        next: ([fiche, volunteerTeams]) => {
          this.fiche.set(fiche);
          this.volunteerTeamOptions.set(
            volunteerTeams.map((v) => ({ value: v.id, label: v.name })),
          );
          this.loading.set(false);
        },
        error: () => {
          this.loading.set(false);
          this.showNotice({ kind: 'error', text: 'Impossible de charger la fiche.' });
        },
      });
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  protected reload(): void {
    this.api.fiche(this.groupId()).subscribe({
      next: (fiche) => this.fiche.set(fiche),
      error: () => this.showNotice({ kind: 'error', text: 'Rechargement impossible.' }),
    });
  }

  protected linkSequence(sequenceId: number): void {
    this.api.linkSequence(this.groupId(), sequenceId).subscribe({
      next: () => this.reload(),
      error: (err) => this.showNotice({ kind: 'error', text: this.readError(err, 'Lien impossible.') }),
    });
  }

  protected unlinkSequence(sequence: GatheringSequenceRef): void {
    this.confirmDialog
      .ask({
        title: 'Retirer le créneau',
        message: `Retirer le lien avec « ${sequence.title} » (${sequence.eventDate} ${sequence.startTime}) ? Les autres créneaux et groupes ne changent pas.`,
        yes: 'Retirer',
      })
      .subscribe((ok) => {
        if (!ok) return;
        this.api.unlinkSequence(this.groupId(), sequence.id).subscribe({
          next: () => this.reload(),
          error: (err) => this.showNotice({ kind: 'error', text: this.readError(err, 'Retrait impossible.') }),
        });
      });
  }

  protected startEdit(): void {
    const f = this.fiche();
    if (!f) return;
    this.editName.set(f.name);
    this.editCategory.set(f.category);
    this.editCapacity.set(f.capacity == null ? '' : String(f.capacity));
    this.editLocation.set(f.location ?? '');
    this.editPlace.set({ placeId: f.placeId ?? null, roomId: f.roomId ?? null });
    this.editNotes.set(f.notes ?? '');
    this.editing.set(true);
  }

  protected saveEdit(): void {
    if (!this.editName().trim() || this.busy()) return;
    const capacityRaw = String(this.editCapacity() ?? '').trim();
    const capacity = capacityRaw === '' ? null : Number(capacityRaw);
    if (capacity !== null && (!Number.isInteger(capacity) || capacity <= 0)) {
      this.showNotice({ kind: 'error', text: 'Capacité invalide : un nombre entier positif, ou vide.' });
      return;
    }
    this.busy.set(true);
    const send = (confirm: boolean) =>
      this.api.updateGroup(this.groupId(), {
        name: this.editName().trim(),
        category: this.editCategory() ?? 'MIXTE',
        capacityPersons: capacity,
        location: this.editLocation().trim() || null,
        placeId: this.editPlace().placeId,
        roomId: this.editPlace().roomId,
        notes: this.editNotes().trim() || null,
        ...(confirm ? { confirmReplaceLocation: true } : {}),
      });
    const done = () => {
      this.busy.set(false);
      this.editing.set(false);
      this.showNotice({ kind: 'info', text: 'Fiche mise à jour.' });
      this.reload();
    };
    send(false).subscribe({
      next: done,
      error: (err) => {
        const body = err?.error as { code?: string; from?: string; to?: string } | undefined;
        if (err?.status === 409 && body?.code === 'LOCATION_REPLACE') {
          // Jamais de remplacement silencieux du texte de lieu : on demande, puis on renvoie avec confirmation.
          this.confirmDialog
            .ask({ title: 'Remplacer le lieu ?', message: `Le texte actuel « ${body.from ?? ''} » sera remplacé par « ${body.to ?? ''} ».`, yes: 'Remplacer' })
            .subscribe((ok) => {
              if (!ok) return this.busy.set(false);
              send(true).subscribe({
                next: done,
                error: (e2) => {
                  this.busy.set(false);
                  this.showNotice({ kind: 'error', text: this.readError(e2, 'Enregistrement impossible.') });
                },
              });
            });
          return;
        }
        this.busy.set(false);
        this.showNotice({ kind: 'error', text: this.readError(err, 'Enregistrement impossible.') });
      },
    });
  }

  protected attachVolunteerTeam(): void {
    const id = this.volunteerTeamToAdd();
    if (!id || this.busy()) return;
    this.busy.set(true);
    this.api.attachVolunteerTeam(this.groupId(), id).subscribe({
      next: () => {
        this.busy.set(false);
        this.volunteerTeamToAdd.set(null);
        this.reload();
      },
      error: (err) => {
        this.busy.set(false);
        this.showNotice({ kind: 'error', text: this.readError(err, 'Rattachement impossible.') });
      },
    });
  }

  protected detachVolunteerTeam(volunteerTeamId: number, name: string): void {
    this.confirmDialog
      .ask({
        title: 'Retirer l\'équipe opérationnelle',
        message: `Détacher « ${name} » de ce groupe ?`,
        yes: 'Retirer',
      })
      .subscribe((ok) => {
        if (!ok) return;
        this.api.detachVolunteerTeam(this.groupId(), volunteerTeamId).subscribe({
          next: () => this.reload(),
          error: (err) =>
            this.showNotice({ kind: 'error', text: this.readError(err, 'Retrait impossible.') }),
        });
      });
  }

  protected addManager(): void {
    const person = this.managerToAdd();
    const f = this.fiche();
    if (!person || !f || this.busy()) return;
    const ids = [...f.managers.map((m) => m.userId), person.id];
    this.saveManagers(ids, `« ${personLabel(person)} » est maintenant responsable du groupe.`);
    this.managerToAdd.set(null);
  }

  protected removeManager(userId: number): void {
    const f = this.fiche();
    if (!f) return;
    this.saveManagers(
      f.managers.map((m) => m.userId).filter((id) => id !== userId),
      'Responsable retiré.',
    );
  }

  private saveManagers(userIds: number[], successText: string): void {
    this.busy.set(true);
    this.api.setManagers(this.groupId(), userIds).subscribe({
      next: () => {
        this.busy.set(false);
        this.showNotice({ kind: 'info', text: successText });
        this.reload();
      },
      error: (err) => {
        this.busy.set(false);
        this.showNotice({ kind: 'error', text: this.readError(err, 'Nomination impossible.') });
      },
    });
  }

  protected gaugeRatio(): number {
    const f = this.fiche();
    if (!f?.capacity) return 0;
    return Math.min(1, f.persons / f.capacity);
  }

  /** Champ Taiga type=number : la valeur émise est un number (ou null si vidé), on stocke une chaîne. */
  protected asText(value: unknown): string {
    return value == null ? '' : String(value);
  }

  /** Affiche le message en haut de page et le ramène dans le champ de vision (mobile : le formulaire est long). */
  private showNotice(notice: Notice): void {
    this.notice.set(notice);
    globalThis.scrollTo?.({ top: 0, behavior: 'smooth' });
  }

  private readError(err: unknown, fallback: string): string {
    const message = (err as { error?: { message?: string | string[] } })?.error?.message;
    return Array.isArray(message) ? message.join(' ') : message || fallback;
  }
}
