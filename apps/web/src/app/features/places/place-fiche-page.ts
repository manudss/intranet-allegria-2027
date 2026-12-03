import { placeInitials } from './place-initials';
import { Subscription } from 'rxjs';
import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { TuiButton, TuiInput, TuiLabel } from '@taiga-ui/core';
import { TuiTabs } from '@taiga-ui/kit';
import { PageLayoutComponent } from '../../shared/ui-components';
import { PersonPickerComponent, PersonSummary } from '../../shared/person-picker.component';
import { DatePipe, TitleCasePipe } from '@angular/common';
import { MyAccessService } from '../../core/my-access.service';
import { SelectFieldComponent, SelectOption } from '../../shared/select-field.component';
import { GatheringGroupPickerComponent } from '../gathering-groups/gathering-group-picker.component';
import { GatheringGroupsApiService } from '../gathering-groups/gathering-groups.api';
import { CATEGORY_LABELS, GatheringGroupOption, toGroupOptions } from '../gathering-groups/gathering-groups.models';
import { ProgramApiService, VolunteerMissionsApiService } from '../../services/api.services';
import { PlacesApiService } from './places.api';
import { PLACE_KIND_COLORS, PLACE_KIND_LABELS, PLACE_TRACK_LABELS, PLACE_TRACK_LOGOS, PlaceFiche } from './places.models';
import { PlaceFormComponent } from './place-form.component';
import { tabFromQuery } from './places-stats';
import { PlacesMapComponent } from './places-map.component';
import { RichTextComponent } from '../../shared/rich-text/rich-text.component';

type TeamOption = { id: number; name: string };
type Tab = 'infos' | 'events' | 'shifts' | 'groups' | 'teams' | 'rooms';

/** Fiche lieu en pleine page (maquette A) : infos, carte, et un onglet par relation visible selon les droits. */
@Component({
  selector: 'app-place-fiche-page',
  standalone: true,
  imports: [RichTextComponent, RouterLink, DatePipe, TitleCasePipe, SelectFieldComponent, GatheringGroupPickerComponent, FormsModule, PageLayoutComponent, PlaceFormComponent, PlacesMapComponent, PersonPickerComponent, TuiButton, TuiTabs, TuiLabel, ...TuiInput],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './place-fiche-page.html',
  styleUrls: ['./place-fiche-page.scss'],
})
export class PlaceFichePageComponent implements OnInit {
  private readonly api = inject(PlacesApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly http = inject(HttpClient);
  private readonly access = inject(MyAccessService);
  private readonly missionsApi = inject(VolunteerMissionsApiService);
  private readonly programApi = inject(ProgramApiService);
  private readonly groupsApi = inject(GatheringGroupsApiService);

  readonly initials = placeInitials;
  readonly kindLabel = PLACE_KIND_LABELS;
  readonly kindColor = PLACE_KIND_COLORS;
  readonly trackLabel = PLACE_TRACK_LABELS;
  readonly trackLogos = PLACE_TRACK_LOGOS;
  readonly categoryLabel = CATEGORY_LABELS;
  readonly canEditGroups = () => this.access.can('GATHERING_GROUPS', 'EDIT');
  readonly shiftStatusLabel: Record<string, string> = { TODO: 'À faire', ASSIGNED: 'Assigné', IN_PROGRESS: 'En cours', DONE: 'Terminé', CANCELLED: 'Annulé', NOT_DONE: 'Non réalisé' };
  readonly addingGroup = signal(false);
  readonly groupOptions = signal<GatheringGroupOption[]>([]);
  readonly teamToAdd = signal<number | null>(null);
  readonly canEditMissions = () => this.access.can('OPERATIONAL_TEAMS', 'EDIT');
  readonly missionChoices = signal<SelectOption<number>[]>([]);
  readonly missionPick = signal<number | null>(null);
  readonly shiftChoices = signal<SelectOption<number>[]>([]);
  readonly shiftPick = signal<number | null>(null);
  readonly addingShift = signal(false);
  readonly canEditEvents = () => this.access.can('AGENDA', 'EDIT');
  readonly addingEvent = signal(false);
  readonly eventChoices = signal<SelectOption<number>[]>([]);
  readonly eventPick = signal<number | null>(null);
  readonly fiche = signal<PlaceFiche | null>(null);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly editing = signal(false);
  readonly tab = signal<Tab>('infos');
  readonly feedback = signal<{ text: string; error: boolean } | null>(null);
  readonly newRoom = signal('');
  readonly teamOptions = signal<TeamOption[] | null>(null);
  readonly teamIds = signal<number[]>([]);
  readonly editingTeams = signal(false);
  readonly renaming = signal<{ id: number; name: string } | null>(null);

  /** Onglets : une relation n'a d'onglet que si la personne a le droit sur son module (le compteur suit le même droit). */
  readonly tabs = computed<{ key: Tab; label: string }[]>(() => {
    const f = this.fiche();
    if (!f) return [];
    const r = f.relations;
    const out: { key: Tab; label: string }[] = [{ key: 'infos', label: 'Infos' }];
    if (r.events.visible) out.push({ key: 'events', label: `Événements ${r.events.count}` });
    if (r.shifts.visible) out.push({ key: 'shifts', label: `Créneaux bénévoles ${r.shifts.count}` });
    if (r.groups.visible) out.push({ key: 'groups', label: `Groupes ${r.groups.count}` });
    if (r.teams.visible) out.push({ key: 'teams', label: `Équipes ${r.teams.count}` });
    out.push({ key: 'rooms', label: `Salles ${f.rooms.length}` });
    return out;
  });
  readonly tabIndex = computed(() => Math.max(0, this.tabs().findIndex((t) => t.key === this.tab())));
  readonly hiddenSome = computed(() => {
    const r = this.fiche()?.relations;
    return !!r && (!r.events.visible || !r.shifts.visible || !r.groups.visible || !r.teams.visible);
  });
  readonly mapPlaces = computed(() => (this.fiche() ? [this.fiche()!] : []));
  readonly itinerary = computed(() => {
    const f = this.fiche();
    if (!f || f.latitude == null || f.longitude == null) return null;
    return `https://www.openstreetmap.org/?mlat=${f.latitude}&mlon=${f.longitude}#map=18/${f.latitude}/${f.longitude}`;
  });
  readonly fullAddress = computed(() => {
    const f = this.fiche();
    return f ? [f.address, [f.postalCode, f.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') : '';
  });

  /** Date ISO d'une valeur texte PostgreSQL (« 2027-10-31 08:00:00+00 »). */
  at(v: string): Date {
    return new Date(v.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00'));
  }

  /** Événements regroupés par jour, comme l'agenda de la page Événements. */
  readonly eventDays = computed(() => {
    const items = this.fiche()?.relations.events.items ?? [];
    const days = new Map<string, typeof items>();
    for (const e of items) days.set(e.eventDate, [...(days.get(e.eventDate) ?? []), e]);
    return [...days].map(([date, events]) => ({ date, events }));
  });

  /** Équipes encore proposables : celles du lieu en sont retirées. */
  readonly teamChoices = computed<SelectOption<number>[]>(() =>
    (this.teamOptions() ?? []).filter((t) => !this.teamIds().includes(t.id)).map((t) => ({ value: t.id, label: t.name })),
  );

  ngOnInit(): void {
    this.access.load();
    this.reload();
  }

  reload(): void {
    const id = Number(this.route.snapshot.paramMap.get('id'));
    this.api.fiche(id).subscribe({
      next: (f) => {
        this.fiche.set(f);
        this.teamIds.set(f.relations.teams.items?.map((t) => t.id) ?? []);
        this.loading.set(false);
        // Lien profond depuis la liste (?onglet=events|shifts|groups|rooms) ; onglet absent (droit) = Infos.
        const wanted = tabFromQuery(this.route.snapshot.queryParamMap.get('onglet'));
        if (wanted && this.tabs().some((t) => t.key === wanted)) {
          this.tab.set(wanted);
          if (wanted === 'teams') this.loadTeamOptions();
        }
      },
      error: (e) => {
        this.loading.set(false);
        this.error.set(e?.status === 404 ? 'Lieu introuvable.' : 'Fiche indisponible (droits ou réseau).');
      },
    });
  }

  selectTab(i: number): void {
    const t = this.tabs()[i];
    if (t) {
      this.tab.set(t.key);
      if (t.key === 'teams') this.loadTeamOptions();
    }
  }

  onSaved(): void {
    this.editing.set(false);
    this.reload();
    this.say('Lieu enregistré.');
  }

  private say(text: string, error = false): void {
    this.feedback.set({ text, error });
  }
  private fail(e: { error?: { message?: string | string[] } }): void {
    const m = e?.error?.message;
    this.say(Array.isArray(m) ? m.join(', ') : (m ?? 'Action impossible.'), true);
  }

  readonly changingResp = signal(false);

  setResponsible(p: PersonSummary | null): void {
    const f = this.fiche();
    if (!f) return;
    this.api.update(f.id, { responsibleVolunteerId: p?.id ?? null }).subscribe({ next: () => { this.reload(); this.say('Responsable enregistré.'); }, error: (e) => this.fail(e) });
  }

  addRoom(): void {
    const f = this.fiche();
    const name = this.newRoom().trim();
    if (!f || !name) return;
    this.api.addRoom(f.id, name).subscribe({ next: () => { this.newRoom.set(''); this.reload(); this.say('Salle ajoutée.'); }, error: (e) => this.fail(e) });
  }
  saveRename(): void {
    const f = this.fiche();
    const r = this.renaming();
    if (!f || !r || !r.name.trim()) return;
    this.api.renameRoom(f.id, r.id, r.name.trim()).subscribe({ next: () => { this.renaming.set(null); this.reload(); this.say('Salle renommée.'); }, error: (e) => this.fail(e) });
  }
  removeRoom(id: number): void {
    const f = this.fiche();
    if (!f) return;
    this.api.removeRoom(f.id, id).subscribe({ next: () => { this.reload(); this.say('Salle supprimée.'); }, error: (e) => this.fail(e) });
  }

  startTeams(): void {
    this.editingTeams.set(true);
    if (this.teamOptions() === null) {
      this.http.get<TeamOption[]>('/api/volunteer-teams').subscribe({ next: (t) => this.teamOptions.set(t), error: () => { this.teamOptions.set([]); this.say('Liste des équipes indisponible (droits).', true); } });
    }
  }
  toggleTeam(id: number): void {
    const cur = this.teamIds();
    this.teamIds.set(cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]);
  }
  saveTeams(): void {
    const f = this.fiche();
    if (!f) return;
    this.api.setTeams(f.id, this.teamIds()).subscribe({ next: () => { this.editingTeams.set(false); this.reload(); this.say('Équipes du lieu enregistrées.'); }, error: (e) => this.fail(e) });
  }

  /** Groupes : ouvre le sélecteur évolué (même composant que sur la fiche événement). */
  toggleAddGroup(): void {
    const open = !this.addingGroup();
    this.addingGroup.set(open);
    if (open) {
      this.groupsApi.list().subscribe({ next: (r) => this.groupOptions.set(toGroupOptions(r)), error: () => this.groupOptions.set([]) });
    }
  }
  attachGroup(g: GatheringGroupOption, confirm = false): void {
    const f = this.fiche();
    if (!f) return;
    this.groupsApi.updateGroup(g.groupId, { placeId: f.id, ...(confirm ? { confirmReplaceLocation: true } : {}) }).subscribe({
      next: () => { this.addingGroup.set(false); this.reload(); this.say(`Groupe « ${g.name} » rattaché à ce lieu.`); },
      error: (e) => this.replaceOrFail(e, () => this.attachGroup(g, true)),
    });
  }
  detachGroup(id: number, name: string): void {
    this.groupsApi.updateGroup(id, { placeId: null, roomId: null }).subscribe({
      next: () => { this.reload(); this.say(`Groupe « ${name} » retiré de ce lieu.`); },
      error: (e) => this.fail(e),
    });
  }
  groupIds(): number[] {
    return this.fiche()?.relations.groups.items?.map((g) => g.id) ?? [];
  }

  /** Équipes : ajout par sélecteur, retrait par bouton, enregistrement immédiat. */
  loadTeamOptions(): void {
    if (this.teamOptions() === null) {
      this.http.get<TeamOption[]>('/api/volunteer-teams').subscribe({ next: (t) => this.teamOptions.set(t), error: () => { this.teamOptions.set([]); this.say('Liste des équipes indisponible (droits).', true); } });
    }
  }
  addTeam(id: number | null): void {
    const f = this.fiche();
    if (!f || id == null) return;
    this.api.addTeam(f.id, id).subscribe({ next: () => { this.teamToAdd.set(null); this.reload(); this.say('Équipe ajoutée au lieu.'); }, error: (e) => this.fail(e) });
  }
  removeTeam(id: number): void {
    const f = this.fiche();
    if (!f) return;
    this.api.removeTeam(f.id, id).subscribe({ next: () => { this.reload(); this.say('Équipe retirée du lieu.'); }, error: (e) => this.fail(e) });
  }

  /** Missions et créneaux : on choisit une mission, puis la mission elle-même ou l'un de ses créneaux. */
  toggleAddShift(): void {
    const open = !this.addingShift();
    this.addingShift.set(open);
    if (open && this.missionChoices().length === 0) {
      this.missionsApi.listFiltered().subscribe({
        next: (ms) => this.missionChoices.set(ms.map((m) => ({ value: m.id, label: m.title }))),
        error: () => this.say('Liste des missions indisponible (droits).', true),
      });
    }
  }
  pickMission(id: number | null): void {
    this.missionPick.set(id);
    this.shiftPick.set(null);
    this.shiftChoices.set([]);
    if (id == null) return;
    this.missionsApi.listShifts(id).subscribe({
      next: (list) => this.shiftChoices.set(list.map((s) => ({ value: s.id, label: `${new Date(s.startAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })} – ${new Date(s.endAt).toLocaleTimeString('fr-FR', { timeStyle: 'short' })}${s.placeId === this.fiche()?.id ? ' (déjà ici)' : ''}` }))),
      error: () => this.say('Créneaux indisponibles (droits).', true),
    });
  }
  /** Remplacement d'un texte de lieu existant : jamais silencieux. Le serveur nomme l'ancien texte (409), l'utilisateur confirme, puis on rejoue avec confirmation. */
  readonly pendingReplace = signal<{ text: string; run: () => void } | null>(null);
  private replaceOrFail(e: { error?: { code?: string; message?: string | string[] } }, run: () => void): void {
    if (e?.error?.code === 'LOCATION_REPLACE') {
      this.pendingReplace.set({ text: String(e.error.message), run });
      return;
    }
    this.fail(e);
  }
  confirmReplace(): void {
    const p = this.pendingReplace();
    this.pendingReplace.set(null);
    p?.run();
  }
  cancelReplace(): void {
    this.pendingReplace.set(null);
  }
  attachMission(confirm = false): void {
    const f = this.fiche();
    const id = this.missionPick();
    if (!f || id == null) return;
    this.missionsApi.update(id, { placeId: f.id, ...(confirm ? { confirmReplaceLocation: true } : {}) }).subscribe({
      next: () => this.afterShiftLink('Mission rattachée à ce lieu.'),
      error: (e) => this.replaceOrFail(e, () => this.attachMission(true)),
    });
  }
  attachShift(confirm = false): void {
    const f = this.fiche();
    const m = this.missionPick();
    const s = this.shiftPick();
    if (!f || m == null || s == null) return;
    this.missionsApi.updateShift(m, s, { placeId: f.id, ...(confirm ? { confirmReplaceLocation: true } : {}) }).subscribe({
      next: () => this.afterShiftLink('Créneau rattaché à ce lieu.'),
      error: (e) => this.replaceOrFail(e, () => this.attachShift(true)),
    });
  }
  detachShift(missionId: number, shiftId: number): void {
    this.missionsApi.updateShift(missionId, shiftId, { placeId: null, roomId: null }).subscribe({ next: () => { this.reload(); this.say('Créneau détaché du référentiel : son texte de lieu reste affiché comme texte libre.'); }, error: (e) => this.fail(e) });
  }
  detachMission(id: number): void {
    this.missionsApi.update(id, { placeId: null, roomId: null }).subscribe({ next: () => { this.reload(); this.say('Mission détachée du référentiel : son texte de lieu reste affiché comme texte libre.'); }, error: (e) => this.fail(e) });
  }
  private afterShiftLink(text: string): void {
    this.addingShift.set(false);
    this.missionPick.set(null);
    this.shiftPick.set(null);
    this.shiftChoices.set([]);
    this.reload();
    this.say(text);
  }

  /** Événements : choisir une séquence de l'agenda et la rattacher à ce lieu ; la conséquence est annoncée, le serveur applique les règles d'ordonnancement et explique ses refus. */
  toggleAddEvent(): void {
    const open = !this.addingEvent();
    this.addingEvent.set(open);
    if (!open) return;
    this.groupsApi.sequenceOptions().subscribe({
      next: (list) => {
        this.eventChoices.set(list.map((e) => ({ value: e.id, label: `${e.eventDate.slice(8, 10)}/${e.eventDate.slice(5, 7)} ${e.startTime.slice(0, 5)} · ${e.title} (${e.location})` })));
      },
      error: () => this.say('Liste des événements indisponible (droits).', true),
    });
  }
  /** Conséquence annoncée par le serveur lui-même (simulation sans écriture : mêmes contrôles, mêmes refus). */
  /** Simulation en cours : une réponse d'un ancien choix ne doit jamais écraser la conséquence du choix courant. */
  private previewSub?: Subscription;
  readonly eventConsequence = signal('');
  readonly eventRefused = signal(false);
  pickEvent(id: number | null): void {
    this.eventPick.set(id);
    this.eventConsequence.set('');
    this.eventRefused.set(false);
    const f = this.fiche();
    if (id == null || !f) return;
    this.previewSub?.unsubscribe();
    this.previewSub = this.programApi.previewSequencePlace(id, f.id).subscribe({
      next: (p) => this.eventPick() === id && this.eventConsequence.set(
        p.move
          ? `L’événement quitte la ligne « ${p.from} » et passe en fin de la ligne « ${p.to} » de l’agenda ; son ancien voisin est reconnecté à l’événement précédent.`
          : `Sa ligne « ${p.from} » est déjà celle de ce lieu : seul le lien avec le référentiel est ajouté, ligne et libellé ne changent pas.`),
      error: (e) => {
        if (this.eventPick() !== id) return;
        this.eventRefused.set(true);
        this.eventConsequence.set(e?.error?.message ?? 'Rattachement impossible.');
      },
    });
  }
  attachEvent(): void {
    const f = this.fiche();
    const id = this.eventPick();
    if (!f || id == null) return;
    this.programApi.updateSequence(id, { placeId: f.id }).subscribe({
      next: () => { this.addingEvent.set(false); this.eventPick.set(null); this.reload(); this.say('Événement rattaché à ce lieu.'); },
      error: (e) => this.say(e?.error?.message ?? 'Rattachement refusé.', true),
    });
  }
  detachEvent(id: number): void {
    this.programApi.updateSequence(id, { placeId: null }).subscribe({
      next: () => { this.reload(); this.say('Événement détaché du référentiel ; sa ligne d’agenda et son libellé ne changent pas.'); },
      error: (e) => this.say(e?.error?.message ?? 'Détachement refusé.', true),
    });
  }

  copyAddress(): void {
    void navigator.clipboard?.writeText(this.fullAddress());
    this.say('Adresse copiée.');
  }
  back(): void {
    void this.router.navigate(['/lieux']);
  }
}

