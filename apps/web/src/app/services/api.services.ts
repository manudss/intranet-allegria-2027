import {
  EventMissionTiming,
  EventMissionPhase,
  EventShiftBindingDraft,
  EventBindingPreview,
} from '../models/models';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import {
  AssignmentPayload,
  BenevoleAssignment,
  ApplyRepartitionEntry,
  ApplyRepartitionResult,
  RepartitionFilters,
  RepartitionTeamRow,
  RepartitionVolunteersResult,
  DashboardGlobalSummary,
  DashboardLocationRow,
  DashboardTeamSummary,
  DashboardTimeline,
  DashboardTodoList,
  DashboardWhoDoesWhatResult,
  DeleteResponse,
  EventPreparationTask,
  EventTaskCreatePayload,
  EventTaskUpdatePayload,
  Group,
  GroupPayload,
  ApplyJeunesRepartitionEntry,
  ApplyJeunesRepartitionResult,
  BulkCreateTeamsResult,
  JeunesRepartitionFilters,
  JeunesRepartitionParams,
  JeunesRepartitionParticipantsResult,
  JeunesRepartitionTeamRow,
  ProposeJeunesRepartitionResult,
  HostFamily,
  HostFamilyPayload,
  LoginCredentials,
  LoginResponse,
  Participant,
  ParticipantHealth,
  ParticipantHealthPayload,
  ParticipantHostFamilyAssignment,
  ParticipantPayload,
  ParticipantSearchResult,
  PersonType,
  ProgramChangeLogEntry,
  ProgramDay,
  ProgramInsertPreview,
  ProgramResizePreview,
  ProgramSequenceCreatePayload,
  ProgramSequenceUpdatePayload,
  ProgramSequence,
  ProgramSequenceDetail,
  ProgramSequenceDiff,
  ProgramSequenceDraft,
  SkillCount,
  StatusCounters,
  Team,
  TeamParticipant,
  TeamParticipantRole,
  TeamPayload,
  User,
  VolunteerAuditAction,
  VolunteerAuditLogSearchParams,
  VolunteerAuditLogSearchResult,
  Volunteer,
  VolunteerMission,
  VolunteerMissionPayload,
  VolunteerMissionStatus,
  VolunteerMissionStatusPayload,
  VolunteerSkill,
  VolunteerSkillPayload,
  VolunteerSkillType,
  VolunteerShift,
  VolunteerShiftAssignment,
  VolunteerShiftAssignmentPayload,
  VolunteerShiftAssignmentSearchParams,
  VolunteerShiftAssignmentStatus,
  VolunteerShiftAssignmentStatusPayload,
  VolunteerShiftAssignmentVolunteerSearchResult,
  VolunteerShiftPayload,
  VolunteerShiftStatus,
  VolunteerShiftStatusPayload,
  VolunteerTag,
  VolunteerTagPayload,
  VolunteerTeam,
  VolunteerTeamMembership,
  VolunteerTeamType,
  VolunteerTeamTypePayload,
  VolunteerTeamMembershipPayload,
  VolunteerTeamPayload,
  VolunteerPayload,
  DocumentCategory,
  DocumentCategoryPayload,
  DocumentLink,
  DocumentLinkPayload,
} from '../models/models';

@Injectable()
abstract class CrudApi<T, P> {
  protected abstract readonly path: string;
  protected readonly http = inject(HttpClient);
  list(): Observable<T[]> {
    return this.http.get<T[]>(this.path);
  }
  get(id: number): Observable<T> {
    return this.http.get<T>(`${this.path}/${id}`);
  }
  create(payload: P): Observable<T> {
    return this.http.post<T>(this.path, payload);
  }
  update(id: number, payload: Partial<P>): Observable<T> {
    return this.http.patch<T>(`${this.path}/${id}`, payload);
  }
  delete(id: number): Observable<DeleteResponse> {
    return this.http.delete<DeleteResponse>(`${this.path}/${id}`);
  }
}

@Injectable({ providedIn: 'root' })
export class ParticipantsApiService extends CrudApi<Participant, ParticipantPayload> {
  protected readonly path = '/api/participants';
  getParticipants(filters?: { groupId?: number; diocese?: string }): Observable<Participant[]> {
    let params = new HttpParams();
    if (filters?.groupId) params = params.set('groupId', filters.groupId);
    if (filters?.diocese) params = params.set('diocese', filters.diocese);
    return this.http.get<Participant[]>(this.path, { params });
  }
  getParticipant(id: number) {
    return this.get(id);
  }
  createParticipant(payload: ParticipantPayload) {
    return this.create(payload);
  }
  updateParticipant(id: number, payload: Partial<ParticipantPayload>) {
    return this.update(id, payload);
  }
  deleteParticipant(id: number) {
    return this.delete(id);
  }
  search(filters: {
    unassignedOnly?: boolean;
    type?: PersonType | null;
    teamId?: number | null;
    q?: string;
    limit?: number;
    offset?: number;
  }) {
    let params = new HttpParams();
    Object.entries(filters).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '')
        params = params.set(key, String(value));
    });
    return this.http.get<ParticipantSearchResult>(`${this.path}/search`, { params });
  }
}
@Injectable({ providedIn: 'root' })
export class GroupsApiService extends CrudApi<Group, GroupPayload> {
  protected readonly path = '/api/groups';
  getParticipants(id: number) {
    return this.http.get<Participant[]>(`${this.path}/${id}/participants`);
  }
}
@Injectable({ providedIn: 'root' })
export class VolunteersApiService extends CrudApi<Volunteer, VolunteerPayload> {
  protected readonly path = '/api/volunteers';
  listFiltered(filters?: {
    skill?: VolunteerSkillType | null;
    tag?: string;
  }): Observable<Volunteer[]> {
    let params = new HttpParams();
    if (filters?.skill) params = params.set('skill', filters.skill);
    if (filters?.tag) params = params.set('tag', filters.tag);
    return this.http.get<Volunteer[]>(this.path, { params });
  }
}
@Injectable({ providedIn: 'root' })
export class VolunteerSkillsApiService {
  private readonly http = inject(HttpClient);
  list(volunteerId: number): Observable<VolunteerSkill[]> {
    return this.http.get<VolunteerSkill[]>(`/api/volunteers/${volunteerId}/skills`);
  }
  add(volunteerId: number, payload: VolunteerSkillPayload): Observable<VolunteerSkill> {
    return this.http.post<VolunteerSkill>(`/api/volunteers/${volunteerId}/skills`, payload);
  }
  remove(volunteerId: number, skillId: number): Observable<DeleteResponse> {
    return this.http.delete<DeleteResponse>(`/api/volunteers/${volunteerId}/skills/${skillId}`);
  }
  getCounts(): Observable<SkillCount[]> {
    return this.http.get<SkillCount[]>('/api/volunteer-skills/counts');
  }
}
@Injectable({ providedIn: 'root' })
export class VolunteerTagsApiService {
  private readonly http = inject(HttpClient);
  list(volunteerId: number): Observable<VolunteerTag[]> {
    return this.http.get<VolunteerTag[]>(`/api/volunteers/${volunteerId}/tags`);
  }
  add(volunteerId: number, payload: VolunteerTagPayload): Observable<VolunteerTag> {
    return this.http.post<VolunteerTag>(`/api/volunteers/${volunteerId}/tags`, payload);
  }
  remove(volunteerId: number, tagId: number): Observable<DeleteResponse> {
    return this.http.delete<DeleteResponse>(`/api/volunteers/${volunteerId}/tags/${tagId}`);
  }
  getSuggestions(q?: string): Observable<string[]> {
    let params = new HttpParams();
    if (q) params = params.set('q', q);
    return this.http.get<string[]>('/api/volunteer-tags/suggestions', { params });
  }
}
@Injectable({ providedIn: 'root' })
export class VolunteerTeamsApiService extends CrudApi<VolunteerTeam, VolunteerTeamPayload> {
  protected readonly path = '/api/volunteer-teams';

  /** Organigramme des equipes avec leur commission de rattachement. */
  organization() {
    return this.http.get<import('../models/models').VolunteerTeamOrganizationEntry[]>(
      '/api/volunteer-teams/organization',
    );
  }
}
@Injectable({ providedIn: 'root' })
export class VolunteerTeamTypesApiService extends CrudApi<
  VolunteerTeamType,
  VolunteerTeamTypePayload
> {
  protected readonly path = '/api/volunteer-team-types';
}
@Injectable({ providedIn: 'root' })
export class VolunteerTeamMembershipsApiService {
  private readonly http = inject(HttpClient);
  list(volunteerId: number) {
    return this.http.get<VolunteerTeamMembership[]>(
      `/api/volunteers/${volunteerId}/team-memberships`,
    );
  }
  create(volunteerId: number, payload: VolunteerTeamMembershipPayload) {
    return this.http.post<VolunteerTeamMembership>(
      `/api/volunteers/${volunteerId}/team-memberships`,
      payload,
    );
  }
  update(
    volunteerId: number,
    membershipId: number,
    payload: Partial<VolunteerTeamMembershipPayload>,
  ) {
    return this.http.patch<VolunteerTeamMembership>(
      `/api/volunteers/${volunteerId}/team-memberships/${membershipId}`,
      payload,
    );
  }
  delete(volunteerId: number, membershipId: number) {
    return this.http.delete<DeleteResponse>(
      `/api/volunteers/${volunteerId}/team-memberships/${membershipId}`,
    );
  }
}

@Injectable({ providedIn: 'root' })
export class VolunteerMissionsApiService extends CrudApi<
  VolunteerMission,
  VolunteerMissionPayload
> {
  protected readonly path = '/api/volunteer-missions';

  listFiltered(filters?: {
    volunteerTeamId?: number | null;
    location?: string;
    date?: string;
    status?: VolunteerMissionStatus;
  }): Observable<VolunteerMission[]> {
    let params = new HttpParams();
    if (filters?.volunteerTeamId) params = params.set('volunteerTeamId', filters.volunteerTeamId);
    if (filters?.location) params = params.set('location', filters.location);
    if (filters?.date) params = params.set('date', filters.date);
    if (filters?.status) params = params.set('status', filters.status);
    return this.http.get<VolunteerMission[]>(this.path, { params });
  }

  changeStatus(id: number, payload: VolunteerMissionStatusPayload) {
    return this.http.patch<VolunteerMission>(`${this.path}/${id}/status`, payload);
  }

  getStatusCounters(): Observable<StatusCounters> {
    return this.http.get<StatusCounters>(`${this.path}/summary/counters`);
  }

  listShiftsByStatus(
    status: VolunteerShiftStatus,
    mandatory?: boolean,
  ): Observable<VolunteerShift[]> {
    let params = new HttpParams();
    if (mandatory !== undefined) params = params.set('mandatory', String(mandatory));
    return this.http.get<VolunteerShift[]>(`${this.path}/shifts/by-status/${status}`, { params });
  }

  listMissionsByStatus(
    status: VolunteerMissionStatus,
    mandatory?: boolean,
  ): Observable<VolunteerMission[]> {
    let params = new HttpParams();
    if (mandatory !== undefined) params = params.set('mandatory', String(mandatory));
    return this.http.get<VolunteerMission[]>(`${this.path}/missions/by-status/${status}`, {
      params,
    });
  }

  listShifts(missionId: number) {
    return this.http.get<VolunteerShift[]>(`${this.path}/${missionId}/shifts`);
  }

  createShift(missionId: number, payload: VolunteerShiftPayload) {
    return this.http.post<VolunteerShift>(`${this.path}/${missionId}/shifts`, payload);
  }

  updateShift(missionId: number, shiftId: number, payload: Partial<VolunteerShiftPayload>) {
    return this.http.patch<VolunteerShift>(`${this.path}/${missionId}/shifts/${shiftId}`, payload);
  }

  changeShiftStatus(missionId: number, shiftId: number, payload: VolunteerShiftStatusPayload) {
    return this.http.patch<VolunteerShift>(
      `${this.path}/${missionId}/shifts/${shiftId}/status`,
      payload,
    );
  }

  deleteShift(missionId: number, shiftId: number) {
    return this.http.delete<DeleteResponse>(`${this.path}/${missionId}/shifts/${shiftId}`);
  }

  /**
   * Tous les créneaux visibles, avec mission et équipe, pour les vues planning
   * et kanban de la page Missions. Filtres optionnels : équipes, période, statut.
   */
  listAllShifts(filters?: {
    volunteerTeamIds?: number[];
    from?: string;
    to?: string;
    status?: VolunteerShiftStatus;
  }): Observable<VolunteerShift[]> {
    let params = new HttpParams();
    if (filters?.volunteerTeamIds?.length) {
      params = params.set('volunteerTeamIds', filters.volunteerTeamIds.join(','));
    }
    if (filters?.from) params = params.set('from', filters.from);
    if (filters?.to) params = params.set('to', filters.to);
    if (filters?.status) params = params.set('status', filters.status);
    return this.http.get<VolunteerShift[]>(`${this.path}/shifts`, { params });
  }

  getDayView(date: string) {
    const params = new HttpParams().set('date', date);
    return this.http.get<VolunteerShift[]>(`${this.path}/day-view`, { params });
  }
}

@Injectable({ providedIn: 'root' })
export class MySpaceApiService {
  private readonly http = inject(HttpClient);

  /** Rattachements du bénévole authentifié (membre ou coordinateur) : « Mes équipes ». */
  listMyTeamMemberships(): Observable<VolunteerTeamMembership[]> {
    return this.http.get<VolunteerTeamMembership[]>('/api/me/team-memberships');
  }
}

@Injectable({ providedIn: 'root' })
export class VolunteerShiftAssignmentsApiService {
  private readonly http = inject(HttpClient);

  searchVolunteers(params: VolunteerShiftAssignmentSearchParams) {
    let query = new HttpParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') {
        query = query.set(key, String(value));
      }
    });
    return this.http.get<VolunteerShiftAssignmentVolunteerSearchResult[]>(
      '/api/volunteer-shift-assignments/volunteer-search',
      {
        params: query,
      },
    );
  }

  listForShift(missionId: number, shiftId: number, status?: VolunteerShiftAssignmentStatus) {
    const params = status ? new HttpParams().set('status', status) : undefined;
    return this.http.get<VolunteerShiftAssignment[]>(
      `/api/volunteer-missions/${missionId}/shifts/${shiftId}/assignments`,
      {
        params,
      },
    );
  }

  create(missionId: number, shiftId: number, payload: VolunteerShiftAssignmentPayload) {
    return this.http.post<VolunteerShiftAssignment>(
      `/api/volunteer-missions/${missionId}/shifts/${shiftId}/assignments`,
      payload,
    );
  }

  changeStatus(
    missionId: number,
    shiftId: number,
    assignmentId: number,
    payload: VolunteerShiftAssignmentStatusPayload,
  ) {
    return this.http.patch<VolunteerShiftAssignment>(
      `/api/volunteer-missions/${missionId}/shifts/${shiftId}/assignments/${assignmentId}/status`,
      payload,
    );
  }

  cancel(missionId: number, shiftId: number, assignmentId: number, notes?: string | null) {
    return this.http.post<VolunteerShiftAssignment>(
      `/api/volunteer-missions/${missionId}/shifts/${shiftId}/assignments/${assignmentId}/cancel`,
      { notes: notes ?? null },
    );
  }

  listVolunteerPlanning(volunteerId: number, status?: VolunteerShiftAssignmentStatus) {
    const params = status ? new HttpParams().set('status', status) : undefined;
    return this.http.get<VolunteerShiftAssignment[]>(
      `/api/volunteers/${volunteerId}/shift-assignments`,
      { params },
    );
  }
}

@Injectable({ providedIn: 'root' })
export class VolunteerAuditLogsApiService {
  private readonly http = inject(HttpClient);

  list(params: VolunteerAuditLogSearchParams): Observable<VolunteerAuditLogSearchResult> {
    let query = new HttpParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') {
        query = query.set(key, String(value));
      }
    });

    return this.http.get<VolunteerAuditLogSearchResult>('/api/volunteer-audit-logs', {
      params: query,
    });
  }

  getActionOptions(): readonly VolunteerAuditAction[] {
    return Object.values(VolunteerAuditAction);
  }
}

@Injectable({ providedIn: 'root' })
export class TeamsApiService extends CrudApi<Team, TeamPayload> {
  protected readonly path = '/api/teams';
  getParticipants(id: number) {
    return this.http.get<Participant[]>(`${this.path}/${id}/participants`);
  }
}
@Injectable({ providedIn: 'root' })
export class TeamParticipantsApiService {
  private readonly http = inject(HttpClient);
  add(
    teamId: number,
    participantId: number,
    role: TeamParticipantRole = TeamParticipantRole.MEMBER,
    notes: string | null = null,
  ) {
    return this.http.post<TeamParticipant>(`/api/teams/${teamId}/participants`, {
      participantId,
      role,
      notes,
    });
  }
  remove(teamId: number, participantId: number) {
    return this.http.delete<DeleteResponse>(`/api/teams/${teamId}/participants/${participantId}`);
  }
}
@Injectable({ providedIn: 'root' })
export class TeamBenevolesApiService {
  private readonly http = inject(HttpClient);
  /** Toutes les affectations bénévoles → équipes (page de répartition). */
  listAssignments(): Observable<BenevoleAssignment[]> {
    return this.http.get<BenevoleAssignment[]>('/api/benevoles/assignments');
  }
  listForTeam(teamId: number): Observable<BenevoleAssignment[]> {
    return this.http.get<BenevoleAssignment[]>(`/api/teams/${teamId}/benevoles`);
  }
  assign(teamId: number, volunteerId: number): Observable<BenevoleAssignment> {
    return this.http.post<BenevoleAssignment>(`/api/teams/${teamId}/benevoles`, { volunteerId });
  }
  unassign(teamId: number, volunteerId: number) {
    return this.http.delete<DeleteResponse>(`/api/teams/${teamId}/benevoles/${volunteerId}`);
  }

  // ── Page de répartition bénévoles → équipes ──────────────────────────────
  repartitionFilters(): Observable<RepartitionFilters> {
    return this.http.get<RepartitionFilters>('/api/benevoles/repartition/filters');
  }
  repartitionTeams(
    query: {
      search?: string;
      hostingGroupId?: number | null;
      groupId?: number | null;
      fill?: 'all' | 'free' | 'full';
    } = {},
  ): Observable<RepartitionTeamRow[]> {
    return this.http.get<RepartitionTeamRow[]>('/api/benevoles/repartition/teams', {
      params: repartitionParams(query),
    });
  }
  repartitionVolunteers(
    query: {
      search?: string;
      skill?: string;
      tag?: string;
      poleId?: number | null;
      assignment?: 'all' | 'unassigned' | 'assigned';
      limit?: number;
      offset?: number;
    } = {},
  ): Observable<RepartitionVolunteersResult> {
    return this.http.get<RepartitionVolunteersResult>('/api/benevoles/repartition/volunteers', {
      params: repartitionParams(query),
    });
  }
  applyRepartition(assignments: ApplyRepartitionEntry[]): Observable<ApplyRepartitionResult> {
    return this.http.post<ApplyRepartitionResult>('/api/benevoles/repartition/apply', {
      assignments,
    });
  }
}
@Injectable({ providedIn: 'root' })
export class JeunesRepartitionApiService {
  private readonly http = inject(HttpClient);

  repartitionFilters(): Observable<JeunesRepartitionFilters> {
    return this.http.get<JeunesRepartitionFilters>('/api/jeunes/repartition/filters');
  }

  participants(
    query: {
      search?: string;
      type?: 'all' | 'JEUNE' | 'ANIMATEUR';
      ageGroup?: string;
      sex?: string;
      groupId?: number | null;
      city?: string;
      diocese?: string;
      assignment?: 'all' | 'unassigned' | 'assigned';
      limit?: number;
      offset?: number;
    } = {},
  ): Observable<JeunesRepartitionParticipantsResult> {
    return this.http.get<JeunesRepartitionParticipantsResult>(
      '/api/jeunes/repartition/participants',
      {
        params: repartitionParams(query),
      },
    );
  }

  repartitionTeams(
    query: {
      search?: string;
      groupId?: number | null;
      fill?: 'all' | 'free' | 'full';
    } = {},
  ): Observable<JeunesRepartitionTeamRow[]> {
    return this.http.get<JeunesRepartitionTeamRow[]>('/api/jeunes/repartition/teams', {
      params: repartitionParams(query),
    });
  }

  bulkCreateTeams(query: {
    count: number;
    baseName?: string;
    maxSize?: number;
    groupId?: number;
  }): Observable<BulkCreateTeamsResult> {
    return this.http.post<BulkCreateTeamsResult>(
      '/api/jeunes/repartition/teams/bulk-create',
      query,
    );
  }

  propose(
    participantIds: number[],
    teamIds: number[],
    params: Partial<JeunesRepartitionParams>,
  ): Observable<ProposeJeunesRepartitionResult> {
    return this.http.post<ProposeJeunesRepartitionResult>('/api/jeunes/repartition/propose', {
      participantIds,
      teamIds,
      params,
    });
  }

  apply(assignments: ApplyJeunesRepartitionEntry[]): Observable<ApplyJeunesRepartitionResult> {
    return this.http.post<ApplyJeunesRepartitionResult>('/api/jeunes/repartition/apply', {
      assignments,
    });
  }
}

/** Paramètres de requête : ignore les valeurs vides/null. */
function repartitionParams(query: Record<string, unknown>): Record<string, string> {
  const params: Record<string, string> = {};
  for (const [key, value] of Object.entries(query)) {
    if (value !== null && value !== undefined && value !== '' && value !== 'all') {
      params[key] = String(value);
    }
  }
  return params;
}

@Injectable({ providedIn: 'root' })
export class HostFamiliesApiService extends CrudApi<HostFamily, HostFamilyPayload> {
  protected readonly path = '/api/host-families';
  getAssignments(id: number) {
    return this.http.get<ParticipantHostFamilyAssignment[]>(`${this.path}/${id}/assignments`);
  }
}
@Injectable({ providedIn: 'root' })
export class AssignmentsApiService extends CrudApi<
  ParticipantHostFamilyAssignment,
  AssignmentPayload
> {
  protected readonly path = '/api/assignments';
}
@Injectable({ providedIn: 'root' })
export class HealthApiService {
  private readonly http = inject(HttpClient);
  getParticipantHealth(id: number) {
    return this.http.get<ParticipantHealth | null>(`/api/participants/${id}/health`);
  }
  updateParticipantHealth(id: number, payload: ParticipantHealthPayload) {
    return this.http.patch<ParticipantHealth>(`/api/participants/${id}/health`, payload);
  }
}
@Injectable({ providedIn: 'root' })
export class AuthApiService {
  private readonly http = inject(HttpClient);
  login(credentials: LoginCredentials) {
    return this.http.post<LoginResponse>('/api/auth/login', credentials);
  }
  emailOptions() {
    return this.http.get<{ enabled: boolean }>('/api/auth/email-options');
  }

  requestAuthMail(kind: 'magic-link' | 'password-reset', email: string, surface: 'web' | 'mobile') {
    return this.http.post<void>(`/api/auth/${kind}/request`, { email, surface });
  }

  completePasswordReset(newPassword: string) {
    return this.http.post<void>('/api/auth/password-reset/complete', { newPassword });
  }

  logout() {
    return this.http.post<void>('/api/auth/logout', {});
  }

  getCurrentUser() {
    return this.http.get<User>('/api/users/me');
  }
}

// ─── Tableau de bord opérationnel Jour J ─────────────────────────────────────

/** Filtres communs de la page Jour J (équipe, type d'équipe, lieu). */
export interface DashboardFilters {
  volunteerTeamId?: number | null;
  teamTypeId?: number | null;
  placeId?: number | null;
}

@Injectable({ providedIn: 'root' })
export class OperationalDashboardApiService {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/operational-dashboard';

  private params(filters?: Record<string, string | number | undefined | null>): HttpParams {
    let p = new HttpParams();
    if (filters) {
      Object.entries(filters).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') p = p.set(k, String(v));
      });
    }
    return p;
  }

  getGlobalSummary(date?: string, filters?: DashboardFilters): Observable<DashboardGlobalSummary> {
    return this.http.get<DashboardGlobalSummary>(`${this.base}/global`, {
      params: this.params({ date, ...filters }),
    });
  }

  getTeamsSummary(date?: string, filters?: DashboardFilters): Observable<DashboardTeamSummary[]> {
    return this.http.get<DashboardTeamSummary[]>(`${this.base}/teams`, {
      params: this.params({ date, ...filters }),
    });
  }

  getLocationsSummary(date?: string, filters?: DashboardFilters): Observable<DashboardLocationRow[]> {
    return this.http.get<DashboardLocationRow[]>(`${this.base}/locations`, {
      params: this.params({ date, ...filters }),
    });
  }

  getWhoDoesWhat(options: {
    date?: string;
    volunteerTeamId?: number | null;
    teamTypeId?: number | null;
    placeId?: number | null;
    q?: string;
    page?: number;
    limit?: number;
  }): Observable<DashboardWhoDoesWhatResult> {
    return this.http.get<DashboardWhoDoesWhatResult>(`${this.base}/who-does-what`, {
      params: this.params({ ...options }),
    });
  }

  getTimeline(date?: string, filters?: DashboardFilters): Observable<DashboardTimeline> {
    return this.http.get<DashboardTimeline>(`${this.base}/timeline`, {
      params: this.params({ date, ...filters }),
    });
  }

  getTodoList(date?: string, filters?: DashboardFilters): Observable<DashboardTodoList> {
    return this.http.get<DashboardTodoList>(`${this.base}/todo`, {
      params: this.params({ date, ...filters }),
    });
  }

  exportOperationalData(
    kind:
      | 'global-planning'
      | 'team-planning'
      | 'volunteer-planning'
      | 'location-planning'
      | 'confirmed-assignments'
      | 'provisional-assignments'
      | 'unfilled-shifts'
      | 'unfinished-missions',
    options: {
      format: 'xlsx' | 'print' | 'pdf';
      date?: string;
      dateFrom?: string;
      dateTo?: string;
      volunteerTeamId?: number | null;
      teamTypeId?: number | null;
      placeId?: number | null;
      volunteerId?: number | null;
      location?: string | null;
      missionStatus?: string | null;
      shiftStatus?: string | null;
      assignmentStatus?: string | null;
    },
  ): Observable<Blob> {
    return this.http.get(`${this.base}/exports/${kind}`, {
      params: this.params({ ...options }),
      responseType: 'blob',
    });
  }
}

@Injectable({ providedIn: 'root' })
export class ProgramApiService {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/program';

  previewResizeBatch(
    targets: { id: number; durationMinutes: number }[],
  ): Observable<ProgramResizePreview> {
    return this.http.post<ProgramResizePreview>(`${this.base}/resize-batch/preview`, { targets });
  }
  applyResizeBatch(targets: { id: number; durationMinutes: number }[], version: string) {
    return this.http.post(`${this.base}/resize-batch/apply`, { targets, version });
  }
  missionTiming(id: number): Observable<EventMissionTiming> {
    return this.http.get<EventMissionTiming>(`${this.base}/sequences/${id}/mission-timing`);
  }
  setMissionPhase(
    id: number,
    missionId: number,
    phase: EventMissionPhase,
  ): Observable<EventMissionTiming> {
    return this.http.put<EventMissionTiming>(
      `${this.base}/sequences/${id}/missions/${missionId}/phase`,
      { phase },
    );
  }
  previewBinding(id: number, draft: EventShiftBindingDraft): Observable<EventBindingPreview> {
    return this.http.post<EventBindingPreview>(
      `${this.base}/sequences/${id}/shift-binding/preview`,
      draft,
    );
  }
  applyBinding(
    id: number,
    draft: EventShiftBindingDraft,
    version: string,
  ): Observable<EventBindingPreview> {
    return this.http.post<EventBindingPreview>(`${this.base}/sequences/${id}/shift-binding/apply`, {
      ...draft,
      version,
    });
  }
  removeBinding(id: number, shiftId: number) {
    return this.http.delete(`${this.base}/sequences/${id}/shift-binding/${shiftId}`);
  }

  getDay(date: string): Observable<ProgramDay> {
    return this.http.get<ProgramDay>(`${this.base}/days/${date}`);
  }

  previewInsert(
    afterSequenceId: number,
    draft: ProgramSequenceDraft,
  ): Observable<ProgramInsertPreview> {
    return this.http.post<ProgramInsertPreview>(
      `${this.base}/sequences/${afterSequenceId}/insert-after/preview`,
      draft,
    );
  }

  applyInsert(
    afterSequenceId: number,
    draft: ProgramSequenceDraft,
    version: string,
  ): Observable<{ sequence: ProgramSequence; affected: ProgramSequenceDiff[] }> {
    return this.http.post<{ sequence: ProgramSequence; affected: ProgramSequenceDiff[] }>(
      `${this.base}/sequences/${afterSequenceId}/insert-after/apply`,
      { ...draft, version },
    );
  }

  previewResize(sequenceId: number, durationMinutes: number): Observable<ProgramResizePreview> {
    return this.http.patch<ProgramResizePreview>(
      `${this.base}/sequences/${sequenceId}/resize/preview`,
      {
        durationMinutes,
      },
    );
  }

  applyResize(
    sequenceId: number,
    durationMinutes: number,
    version: string,
  ): Observable<{ affected: ProgramSequenceDiff[] }> {
    return this.http.patch<{ affected: ProgramSequenceDiff[] }>(
      `${this.base}/sequences/${sequenceId}/resize/apply`,
      { durationMinutes, version },
    );
  }

  freeze(sequenceId: number): Observable<ProgramSequence> {
    return this.http.patch<ProgramSequence>(`${this.base}/sequences/${sequenceId}/freeze`, {});
  }

  unfreeze(sequenceId: number): Observable<ProgramSequence> {
    return this.http.patch<ProgramSequence>(`${this.base}/sequences/${sequenceId}/unfreeze`, {});
  }

  createSequence(payload: ProgramSequenceCreatePayload): Observable<ProgramSequence> {
    return this.http.post<ProgramSequence>(`${this.base}/sequences`, payload);
  }

  /** Simulation sans écriture du rattachement d'une séquence à un lieu : mêmes contrôles et refus que le serveur. */
  previewSequencePlace(sequenceId: number, placeId: number): Observable<{ dryRun: true; move: boolean; from: string; to: string }> {
    return this.http.patch<{ dryRun: true; move: boolean; from: string; to: string }>(`${this.base}/sequences/${sequenceId}`, { placeId, dryRun: true });
  }

  updateSequence(
    sequenceId: number,
    payload: ProgramSequenceUpdatePayload,
  ): Observable<ProgramSequence> {
    return this.http.patch<ProgramSequence>(`${this.base}/sequences/${sequenceId}`, payload);
  }

  deleteSequence(
    sequenceId: number,
    closeGap = false,
  ): Observable<{ deletedId: number; shiftedMinutes: number }> {
    const params = closeGap ? new HttpParams().set('closeGap', 'true') : new HttpParams();
    return this.http.delete<{ deletedId: number; shiftedMinutes: number }>(
      `${this.base}/sequences/${sequenceId}`,
      { params },
    );
  }

  /** Bouton « Mettre à jour la liste publique » : régénère l'instantané statique. */
  regeneratePublicExport(): Observable<{ dates: string[]; generatedAt: string }> {
    return this.http.post<{ dates: string[]; generatedAt: string }>(
      `${this.base}/public-export`,
      {},
    );
  }

  getPublicExportStatus(): Observable<
    { eventDate: string; generatedAt: string; sequenceCount: number }[]
  > {
    return this.http.get<{ eventDate: string; generatedAt: string; sequenceCount: number }[]>(
      `${this.base}/public-export`,
    );
  }

  /** Fiche événement : détail d'une séquence avec ses groupes concernés. */
  getSequence(sequenceId: number): Observable<ProgramSequenceDetail> {
    return this.http.get<ProgramSequenceDetail>(`${this.base}/sequences/${sequenceId}`);
  }

  /** Remplace les groupes de jeunes concernés par le créneau. */
  setSequenceGroups(sequenceId: number, groupIds: number[]): Observable<ProgramSequenceDetail> {
    return this.http.put<ProgramSequenceDetail>(`${this.base}/sequences/${sequenceId}/groups`, {
      groupIds,
    });
  }

  /** Duplique le créneau hors chaîne (défigé, « (copie) », tâches remises à faire). */
  duplicateSequence(sequenceId: number): Observable<ProgramSequenceDetail> {
    return this.http.post<ProgramSequenceDetail>(
      `${this.base}/sequences/${sequenceId}/duplicate`,
      {},
    );
  }

  listTasks(sequenceId: number): Observable<EventPreparationTask[]> {
    return this.http.get<EventPreparationTask[]>(`${this.base}/sequences/${sequenceId}/tasks`);
  }

  createTask(
    sequenceId: number,
    payload: EventTaskCreatePayload,
  ): Observable<EventPreparationTask> {
    return this.http.post<EventPreparationTask>(
      `${this.base}/sequences/${sequenceId}/tasks`,
      payload,
    );
  }

  updateTask(
    sequenceId: number,
    taskId: number,
    payload: EventTaskUpdatePayload,
  ): Observable<EventPreparationTask> {
    return this.http.patch<EventPreparationTask>(
      `${this.base}/sequences/${sequenceId}/tasks/${taskId}`,
      payload,
    );
  }

  deleteTask(sequenceId: number, taskId: number): Observable<{ deletedId: number }> {
    return this.http.delete<{ deletedId: number }>(
      `${this.base}/sequences/${sequenceId}/tasks/${taskId}`,
    );
  }

  getChangeLog(date?: string, sequenceId?: number): Observable<ProgramChangeLogEntry[]> {
    let params = new HttpParams();
    if (date) params = params.set('date', date);
    if (sequenceId) params = params.set('sequenceId', sequenceId);
    return this.http.get<ProgramChangeLogEntry[]>(`${this.base}/change-log`, { params });
  }
}

// --- Consignes & documents ---

@Injectable({ providedIn: 'root' })
export class DocumentLinksApiService extends CrudApi<DocumentLink, DocumentLinkPayload> {
  protected readonly path = '/api/document-links';

  /** Catalogue filtré côté serveur selon les droits de l'utilisateur connecté. */
  listCatalog(filters?: {
    search?: string;
    categoryId?: number | null;
  }): Observable<DocumentLink[]> {
    let params = new HttpParams();
    if (filters?.search) params = params.set('search', filters.search);
    if (filters?.categoryId != null) params = params.set('categoryId', String(filters.categoryId));
    return this.http.get<DocumentLink[]>(this.path, { params });
  }
}

@Injectable({ providedIn: 'root' })
export class DocumentCategoriesApiService extends CrudApi<
  DocumentCategory,
  DocumentCategoryPayload
> {
  protected readonly path = '/api/document-categories';
}

@Injectable({ providedIn: 'root' })
export class FamilyRegistrationsApiService {
  private http = inject(HttpClient);
  list() {
    return this.http.get<import('../models/models').FamilySpace[]>('/api/family-registrations');
  }
  rules() {
    return this.http.get<import('../models/models').FamilyRules>('/api/family-registrations/rules');
  }
  configure(rules: import('../models/models').FamilyRules) {
    return this.http.patch<import('../models/models').FamilyRules>(
      '/api/family-registrations/rules',
      rules,
    );
  }
  review(family: string, youth: string, revision: number, state: string, reason: string) {
    return this.http.post<import('../models/models').FamilySpace>(
      '/api/family-registrations/' + family + '/youths/' + youth + '/review',
      { revision, state, reason },
    );
  }
  catering() {
    return this.http.get<import('../models/models').CateringNeeds>('/api/catering-needs');
  }
  private static params(query: import('../models/models').RegistrationQuery) {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== '' && v !== null) out[k] = String(v);
    return out;
  }
  page(query: import('../models/models').RegistrationQuery) {
    return this.http.get<import('../models/models').RegistrationStaffPage>('/api/family-registrations/page', {
      params: FamilyRegistrationsApiService.params(query),
    });
  }
  detail(family: string, youth: string) {
    return this.http.get<import('../models/models').RegistrationDetail>(
      '/api/family-registrations/' + family + '/youths/' + youth,
    );
  }
  history(family: string, youth: string) {
    return this.http.get<import('../models/models').RegistrationAuditEntry[]>(
      '/api/family-registrations/' + family + '/youths/' + youth + '/history',
    );
  }
  note(family: string, youth: string, text: string) {
    return this.http.post<import('../models/models').RegistrationAuditEntry[]>(
      '/api/family-registrations/' + family + '/youths/' + youth + '/note',
      { text },
    );
  }
  presence(family: string, youth: string) {
    return this.http.post<{ ok: boolean }>(
      '/api/family-registrations/' + family + '/youths/' + youth + '/presence',
      {},
    );
  }
  staffMembers() {
    return this.http.get<string[]>('/api/family-registrations/staff-members');
  }
  assignMany(items: { family: string; youth: string }[], assignee: string | null) {
    return this.http.post<{ count: number }>('/api/family-registrations/assign', { items, assignee });
  }
  bulkReview(items: { family: string; youth: string }[], state: string, reason: string) {
    return this.http.post<{ done: number; failed: { family: string; youth: string; message: string }[] }>(
      '/api/family-registrations/bulk-review',
      { items, state, reason },
    );
  }
  exportCsv(query: import('../models/models').RegistrationQuery) {
    return this.http.get('/api/family-registrations/export', {
      params: FamilyRegistrationsApiService.params(query),
      responseType: 'blob',
    });
  }
}

/** Listes de diffusion : configuration et état, calculés côté serveur. */
@Injectable({ providedIn: 'root' })
export class MailingListsApiService {
  private readonly http = inject(HttpClient);

  overview() {
    return this.http.get<import('../models/models').MailingListOverview>('/api/mailing-lists');
  }

  update(
    id: number,
    payload: {
      policy?: string;
      audience?: string;
      includeManagersInAudience?: boolean;
      weeklyDigestEnabled?: boolean;
    },
  ) {
    return this.http.patch<{ id: number }>('/api/mailing-lists/' + id, payload);
  }

  setEnabled(id: number, enabled: boolean) {
    return this.http.post<{ id: number; enabled: boolean }>(
      '/api/mailing-lists/' + id + '/activation',
      { enabled },
    );
  }

  create(teamId: number) {
    return this.http.post<{ id: number; localPart: string }>('/api/mailing-lists', { teamId });
  }

  installReference() {
    return this.http.post<{ created: number }>('/api/mailing-lists/reference', {});
  }

  /** Demande une synchronisation, ou une reconstruction complete des listes ouvertes. */
  requestSync(mode: 'sync' | 'recreate') {
    return this.http.post<{ runId: number; lists: number }>(
      '/api/mailing-lists/' + (mode === 'sync' ? 'sync' : 'recreate'),
      {},
    );
  }

  /** Etat reel de la boucle : dernier passage, retard, dernieres executions. */
  syncStatus() {
    return this.http.get<MailingListSyncState>('/api/mailing-lists/runs');
  }
}

export interface MailingListSyncRun {
  id: number;
  mode: string;
  status: string;
  requestedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  listsTotal: number;
  listsDone: number;
  errorCode: string | null;
}

export interface MailingListSyncState {
  enabled: boolean;
  intervalSeconds: number;
  lastPassAt: string | null;
  lastStatus: string | null;
  stale: boolean;
  runs: MailingListSyncRun[];
}
