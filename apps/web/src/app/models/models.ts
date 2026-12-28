export enum ParticipantSex {
  FEMALE = 'FEMALE',
  MALE = 'MALE',
  OTHER = 'OTHER',
  UNDISCLOSED = 'UNDISCLOSED',
}
export enum MejAgeGroup {
  TA = 'TA',
  ES = 'ES',
}
export enum AssignmentStatus {
  PENDING = 'PENDING',
  CONFIRMED = 'CONFIRMED',
  CANCELLED = 'CANCELLED',
}
export type PersonType = 'JEUNE' | 'ANIMATEUR' | 'BENEVOLE';
export type HostFamilyStatus = 'DRAFT' | 'VALIDATED' | 'INACTIVE';
export enum TeamParticipantRole {
  MEMBER = 'MEMBER',
  ASSISTANT = 'ASSISTANT',
}

export enum VolunteerSkillType {
  SECURITY = 'SECURITY',
  ANIMATION = 'ANIMATION',
  LITURGY = 'LITURGY',
  LOGISTICS = 'LOGISTICS',
  HEALTH = 'HEALTH',
  RECEPTION = 'RECEPTION',
  TRANSPORT = 'TRANSPORT',
  ACCOMMODATION = 'ACCOMMODATION',
  COMMUNICATION = 'COMMUNICATION',
  CATERING = 'CATERING',
  CLEANING = 'CLEANING',
  MISCELLANEOUS = 'MISCELLANEOUS',
  OTHER = 'OTHER',
}

export enum VolunteerMissionStatus {
  DRAFT = 'DRAFT',
  TODO = 'TODO',
  IN_PROGRESS = 'IN_PROGRESS',
  DONE = 'DONE',
  CANCELLED = 'CANCELLED',
  NOT_DONE = 'NOT_DONE',
}

export enum VolunteerShiftStatus {
  TODO = 'TODO',
  ASSIGNED = 'ASSIGNED',
  IN_PROGRESS = 'IN_PROGRESS',
  DONE = 'DONE',
  CANCELLED = 'CANCELLED',
  NOT_DONE = 'NOT_DONE',
}

export enum VolunteerShiftAssignmentStatus {
  PROVISIONAL = 'PROVISIONAL',
  CONFIRMED = 'CONFIRMED',
  CANCELLED = 'CANCELLED',
}

export enum VolunteerAuditAction {
  CREATE = 'CREATE',
  UPDATE = 'UPDATE',
  DELETE = 'DELETE',
  STATUS_CHANGED = 'STATUS_CHANGED',
  ASSIGNMENT_CHANGED = 'ASSIGNMENT_CHANGED',
}

export interface Group {
  id: number;
  name: string;
  diocese: string | null;
  arrivalDatetime: string | null;
  departureDatetime: string | null;
  notes: string | null;
}
export interface Participant {
  id: number;
  firstName: string;
  lastName: string;
  /** Null pour les fiches BENEVOLE (adultes, projection d'un bénévole). */
  dateOfBirth: string | null;
  /** Null pour les fiches BENEVOLE. */
  sex: ParticipantSex | null;
  mejAgeGroup: MejAgeGroup | null;
  type: PersonType;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  diocese: string | null;
  city: string | null;
  group: Group | null;
}
export interface User {
  id: number;
  email: string;
  roles: string[];
  isActive?: boolean;
  createdAt?: string;
  updatedAt?: string;
}
export interface Role {
  id: number;
  code: string;
  label: string;
}
export interface Volunteer {
  id: number;
  user: User | null;
  firstName: string;
  lastName: string;
  phone: string | null;
  email: string | null;
  team: string | null;
  isGroupLeader: boolean;
  notes: string | null;
  teamMemberships?: VolunteerTeamMembership[];
  skills?: VolunteerSkill[];
  tags?: VolunteerTag[];
}
export interface VolunteerTeamType {
  id: number;
  code: string;
  label: string;
  description: string | null;
  sortOrder: number;
  isActive: boolean;
}
export type VolunteerTeamTypePayload = {
  code: string;
  label: string;
  description: string | null;
  sortOrder: number;
  isActive: boolean;
};
export interface VolunteerTeam {
  id: number;
  /** @deprecated le type d'équipe disparaît : lire `commission`. */
  typeId?: number | null;
  /** @deprecated le type d'équipe disparaît : lire `commission`. */
  type?: VolunteerTeamType | null;
  /** Commission (ou sous-commission) de rattachement, calculée par l'API. */
  commission?: VolunteerTeamOrganizationEntry['commission'];
  name: string;
  code: string;
  description: string | null;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
  memberships?: VolunteerTeamMembership[];
}
export type VolunteerOrganizationList = (
  { kind: 'responsables' | 'commissions' | 'benevoles' } | { kind: 'other'; label: string }
) &
  ({ state: 'inactive' } | { state: 'active'; postingAddress: string; postingRule: string });

/** View-only, authorized directory projection. No personal contact details. */
export interface VolunteerOrganizationEntry {
  id: number;
  parentTeamId: number | null;
  organizationKind: 'COPIL' | 'COMMISSION' | 'SUB_COMMISSION' | 'TEAM';
  name: string;
  description: string | null;
  usefulInfo: string | null;
  /** Null means the viewer cannot read the people in preparation. */
  preparation: readonly { name: string; alsoInParent: boolean }[] | null;
  /** Null rosters are withheld or unavailable, not empty. */
  dayOfPeople: readonly string[] | null;
  dayOfUnassignedCount: number | null;
  lists: readonly VolunteerOrganizationList[];
}
/** Equipe lue par les ecrans, avec sa commission ou sous-commission de rattachement. */
export interface VolunteerTeamOrganizationEntry {
  id: number;
  name: string;
  code: string;
  organizationKind: 'COPIL' | 'COMMISSION' | 'SUB_COMMISSION' | 'TEAM' | null;
  parentTeamId: number | null;
  isActive: boolean;
  commission: {
    id: number;
    code: string;
    name: string;
    kind: 'COMMISSION' | 'SUB_COMMISSION';
  } | null;
}

export interface VolunteerTeamMembership {
  id: number;
  volunteerId: number;
  volunteerTeamId: number;
  volunteer: Volunteer;
  volunteerTeam: VolunteerTeam;
  startAt: string | null;
  endAt: string | null;
  role: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface VolunteerSkill {
  id: number;
  volunteerId: number;
  skill: VolunteerSkillType;
  createdAt: string;
}
export interface VolunteerMission {
  id: number;
  title: string;
  description: string | null;
  volunteerTeamId: number | null;
  volunteerTeam: VolunteerTeam | null;
  location: string | null;
  placeId?: number | null;
  roomId?: number | null;
  /** Confirme le remplacement d'un texte de lieu existant différent (sinon 409 LOCATION_REPLACE). */
  confirmReplaceLocation?: boolean;
  responsibleVolunteerId: number | null;
  responsibleVolunteer: Volunteer | null;
  status: VolunteerMissionStatus;
  isOptional: boolean;
  createdAt: string;
  updatedAt: string;
  shifts?: VolunteerShift[];
}
export interface VolunteerShift {
  id: number;
  missionId: number;
  mission?: VolunteerMission;
  startAt: string;
  endAt: string;
  location: string | null;
  placeId?: number | null;
  roomId?: number | null;
  confirmReplaceLocation?: boolean;
  capacity: number | null;
  status: VolunteerShiftStatus;
  isOptional: boolean;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  assignments?: VolunteerShiftAssignment[];
  activeAssignmentsCount?: number;
  confirmedAssignmentsCount?: number;
}
export interface VolunteerShiftAssignment {
  id: number;
  volunteerId: number;
  volunteer: Volunteer;
  shiftId: number;
  shift?: VolunteerShift;
  status: VolunteerShiftAssignmentStatus;
  assignedByUserId: number;
  assignedByUser: User;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface VolunteerTag {
  id: number;
  volunteerId: number;
  value: string;
  createdAt: string;
}
export interface VolunteerAuditLog {
  id: number;
  userId: number;
  user: User;
  action: VolunteerAuditAction;
  entityType: string;
  entityId: number;
  beforeData: Record<string, unknown> | null;
  afterData: Record<string, unknown> | null;
  createdAt: string;
}
export interface SkillCount {
  skill: VolunteerSkillType;
  count: number;
}
export interface Team {
  id: number;
  name: string;
  primaryAnimator: Volunteer | null;
  secondaryAnimator: Volunteer | null;
  maxSize: number;
  notes: string | null;
  /** Branche TA / ES de l'équipe ; COMMON = branche non renseignée. */
  track: ProgramSequenceTrack;
}
/** Affectation d'un bénévole à une équipe de rassemblement, en tant qu'adulte. */
export interface BenevoleAssignment {
  volunteerId: number;
  participantId: number;
  teamId: number;
  teamName: string;
  firstName: string;
  lastName: string;
  mission: string | null;
}

export interface TeamParticipant {
  id: number;
  team: Team;
  participant: Participant;
  role: TeamParticipantRole;
  notes: string | null;
}
export interface HostFamily {
  id: number;
  familyName: string;
  address: string;
  postalCode: string;
  city: string;
  phone: string | null;
  email: string | null;
  maxCapacity: number;
  maxUnder18: number;
  parish: string | null;
  notes: string | null;
  latitude: number | null;
  longitude: number | null;
  maxAnimators: number | null;
  constraints: string[] | null;
  tags: string[] | null;
  status: HostFamilyStatus;
  accommodationType?: 'FAMILY' | 'COLLECTIVE';
  hostingGroupId?: number | null;
}
export interface ParticipantHostFamilyAssignment {
  id: number;
  participant: Participant;
  hostFamily: HostFamily;
  arrivalDate: string;
  departureDate: string;
  status: AssignmentStatus;
  notes: string | null;
  type: PersonType;
  groupId: number | null;
  roomLabel: string | null;
}
export interface ParticipantHealth {
  id: number;
  participant: Participant;
  medicalConditions: string | null;
  allergies: string | null;
  medications: string | null;
  specialNeeds: string | null;
  dietaryNotes: string | null;
  emergencyInstructions: string | null;
  lastUpdatedAt: string | null;
  lastUpdatedBy: User | null;
}

export type ParticipantPayload = Pick<
  Participant,
  'firstName' | 'lastName' | 'dateOfBirth' | 'sex'
> & {
  mejAgeGroup: MejAgeGroup | null;
  emergencyContactName: string;
  emergencyContactPhone: string;
  diocese: string;
  city: string;
  groupId: number | null;
};
export interface GroupPayload {
  name: string;
  diocese: string;
  arrivalDatetime: string;
  departureDatetime: string;
  notes: string;
}
export type VolunteerPayload = Pick<Volunteer, 'firstName' | 'lastName' | 'isGroupLeader'> & {
  userId: number | null;
  phone: string;
  email: string;
  team: string;
  notes: string;
};
export type VolunteerTeamPayload = Pick<VolunteerTeam, 'name' | 'code' | 'isActive'> & {
  description: string;
  typeId: number | null;
};
export type VolunteerTeamMembershipPayload = {
  volunteerTeamId: number | null;
  startAt: string | null;
  endAt: string | null;
  role: string;
};
export type VolunteerSkillPayload = { skill: VolunteerSkillType };
export type VolunteerTagPayload = { value: string };
export type VolunteerMissionPayload = {
  title: string;
  description: string;
  volunteerTeamId: number | null;
  location: string;
  placeId?: number | null;
  roomId?: number | null;
  responsibleVolunteerId: number | null;
  status: VolunteerMissionStatus;
  isOptional: boolean;
};
export type VolunteerShiftPayload = {
  startAt: string;
  endAt: string;
  location: string | null;
  placeId?: number | null;
  roomId?: number | null;
  capacity: number | null;
  status: VolunteerShiftStatus;
  isOptional: boolean;
  notes: string | null;
};
export type VolunteerShiftAssignmentPayload = {
  volunteerId: number;
  status: VolunteerShiftAssignmentStatus;
  notes: string | null;
  force?: boolean;
};
export type VolunteerShiftAssignmentStatusPayload = {
  status: VolunteerShiftAssignmentStatus;
  notes?: string | null;
  force?: boolean;
};
export type VolunteerShiftAssignmentSearchParams = {
  shiftId?: number;
  q?: string;
  skill?: VolunteerSkillType | null;
  tag?: string;
  volunteerTeamId?: number | null;
  availableOnly?: boolean;
  startAt?: string;
  endAt?: string;
};
export interface VolunteerShiftAssignmentVolunteerSearchResult {
  volunteer: Volunteer;
  hasOverlap: boolean;
}
export type TeamPayload = Pick<Team, 'name' | 'maxSize' | 'track'> & {
  notes: string;
  /** Délégation (départs/arrivées) : gérée hors de la fiche équipe, jamais envoyée ici. */
  groupId?: number | null;
  primaryAnimatorId: number | null;
  secondaryAnimatorId: number | null;
};
export type HostFamilyPayload = Pick<
  HostFamily,
  | 'familyName'
  | 'address'
  | 'postalCode'
  | 'city'
  | 'maxCapacity'
  | 'maxUnder18'
  | 'latitude'
  | 'longitude'
  | 'maxAnimators'
  | 'constraints'
  | 'tags'
  | 'status'
  | 'accommodationType'
> & { phone: string; email: string; parish: string; notes: string };
export type AssignmentPayload = Pick<
  ParticipantHostFamilyAssignment,
  'arrivalDate' | 'departureDate' | 'status' | 'type' | 'groupId' | 'roomLabel'
> & { notes: string; participantId: number; hostFamilyId: number };
export interface ParticipantSearchResult {
  items: Participant[];
  total: number;
  limit: number;
  offset: number;
}
export interface ParticipantHealthPayload {
  medicalConditions: string;
  allergies: string;
  medications: string;
  specialNeeds: string;
  dietaryNotes: string;
  emergencyInstructions: string;
}
export interface LoginCredentials {
  email: string;
  password: string;
}
export interface LoginResponse {
  user: User;
}
export interface DeleteResponse {
  deleted: true;
}
export interface StatusCounters {
  missions: Record<VolunteerMissionStatus, number>;
  shifts: Record<VolunteerShiftStatus, number>;
}
export interface VolunteerAuditLogSearchResult {
  items: VolunteerAuditLog[];
  total: number;
  limit: number;
  offset: number;
}
export type VolunteerAuditLogSearchParams = {
  limit?: number;
  offset?: number;
  userId?: number | null;
  action?: VolunteerAuditAction | null;
  entityType?: string;
  from?: string;
  to?: string;
};
export type VolunteerMissionStatusPayload = {
  status: VolunteerMissionStatus;
  reason?: string | null;
  force?: boolean;
};
export type VolunteerShiftStatusPayload = {
  status: VolunteerShiftStatus;
  reason?: string | null;
  force?: boolean;
};

// ─── Tableau de bord opérationnel Jour J ─────────────────────────────────────

export interface DashboardShiftsByStatus {
  TODO: number;
  ASSIGNED: number;
  IN_PROGRESS: number;
  DONE: number;
  CANCELLED: number;
  NOT_DONE: number;
}

export interface DashboardGlobalSummary {
  date: string;
  missionCount: number;
  shiftCount: number;
  shiftsByStatus: DashboardShiftsByStatus;
  shiftsWithoutConfirmedAssignment: number;
  understaffedShifts: number;
  assignedVolunteers: number;
  provisionalVolunteers: number;
}

export interface DashboardTeamSummary {
  teamId: number;
  teamName: string;
  teamCode: string;
  missionCount: number;
  shiftsByStatus: DashboardShiftsByStatus;
  totalCapacity: number;
  confirmedVolunteers: number;
  provisionalVolunteers: number;
  alerts: string[];
}

export interface DashboardLocationRow {
  location: string;
  placeId?: number | null;
  shiftsInProgress: number;
  shiftsUpcoming: number;
  assignedVolunteers: number;
  alerts: string[];
}

export interface DashboardWhoDoesWhatShift {
  shiftId: number;
  missionTitle: string;
  missionId: number;
  startAt: string;
  endAt: string;
  location: string | null;
  teamName: string | null;
  assignmentStatus: string;
  shiftStatus: VolunteerShiftStatus;
}

export interface DashboardWhoDoesWhatItem {
  volunteerId: number;
  firstName: string;
  lastName: string;
  shifts: DashboardWhoDoesWhatShift[];
}

export interface DashboardWhoDoesWhatResult {
  items: DashboardWhoDoesWhatItem[];
  total: number;
  limit: number;
  offset: number;
}

export interface DashboardTodoMission {
  missionId: number;
  title: string;
  teamName: string | null;
  location: string | null;
  shiftCount: number;
}

// ─── Module Programme (planification en chaîne des séquences) ──

/** Visibilité d'une séquence : publique (sans connexion, grands temps) ou réservée bénévoles-coordinateurs. */
export enum ProgramSequenceVisibility {
  PUBLIC = 'PUBLIC',
  INTERNAL = 'INTERNAL',
}

export enum ProgramSequenceStatus {
  MOBILE = 'MOBILE',
  FROZEN = 'FROZEN',
}

/** Branche d'une séquence : branche TA / ES ou temps commun. */
export enum ProgramSequenceTrack {
  TA = 'TA',
  ES = 'ES',
  COMMON = 'COMMON',
}

export interface ProgramDocumentLink {
  label: string;
  url: string;
}

export interface ProgramSequence {
  id: number;
  placeId?: number | null;
  roomId?: number | null;
  /** Trajet lié : le créneau est un déplacement (null sinon). */
  trajetId?: number | null;
  eventDate: string;
  location: string;
  title: string;
  /** Heure de début au format HH:mm */
  startTime: string;
  durationMinutes: number;
  /** Heure de fin calculée (HH:mm), dérivée de startTime + durationMinutes */
  endTime: string;
  status: ProgramSequenceStatus;
  track: ProgramSequenceTrack;
  visibility: ProgramSequenceVisibility;
  minDurationMinutes: number | null;
  minMarginMinutes: number | null;
  /** Prédécesseur dans la chaîne principale du lieu/jour ; null = tête de chaîne */
  previousSequenceId: number | null;
  /** Repère commun utilisé pour rattacher des branches parallèles */
  anchorSequenceId: number | null;
  volunteerTeamId: number | null;
  volunteerTeamName: string | null;
  missionIds: number[];
  documentLinks: ProgramDocumentLink[];
  notes: string | null;
  frozenByUserId: number | null;
  frozenByUserName: string | null;
  frozenAt: string | null;
  /** Groupes de rassemblement liés (uniquement dans la réponse de la vue jour). */
  groupIds?: number[];
  /** Répartitions de groupes de rassemblement rattachées (vue jour). */
  gatheringRepartitionIds?: number[];
  gatheringGroupIds?: number[];
}

export interface ProgramDay {
  date: string;
  sequences: ProgramSequence[];
}

/** Corps des requêtes d'insertion (aperçu et application). */
export interface ProgramSequenceDraft {
  title: string;
  durationMinutes: number;
  track?: ProgramSequenceTrack;
  visibility?: ProgramSequenceVisibility;
  volunteerTeamId: number | null;
  notes: string | null;
  minDurationMinutes?: number | null;
  minMarginMinutes?: number | null;
}

export interface ProgramSequenceDiff {
  sequenceId: number;
  title: string;
  before: { startTime: string; endTime: string; durationMinutes: number };
  after: { startTime: string; endTime: string; durationMinutes: number };
}

export type ProgramRecalcOutcome = 'ok' | 'partial' | 'impossible';

export interface ProgramInsertPreview {
  shiftChanges?: EventShiftTimingDiff[];
  kind: 'insert';
  afterSequenceId: number;
  draft: ProgramSequenceDraft;
  /** Séquence à créer (sans id : attribué à l'application par le serveur). */
  newSequence: Pick<
    ProgramSequence,
    'eventDate' | 'location' | 'title' | 'startTime' | 'endTime' | 'durationMinutes'
  >;
  affected: ProgramSequenceDiff[];
  outcome: ProgramRecalcOutcome;
  message: string;
  /** Empreinte de la chaîne, à renvoyer à l'application pour détecter une modification concurrente. */
  version: string;
}

export interface ProgramResizePreview {
  shiftChanges?: EventShiftTimingDiff[];
  kind: 'resize';
  sequenceId: number;
  previousDurationMinutes: number;
  newDurationMinutes: number;
  affected: ProgramSequenceDiff[];
  stoppedAtFrozenId: number | null;
  marginMinutes: number | null;
  outcome: ProgramRecalcOutcome;
  message: string;
  version: string;
}

export type ProgramPreview = ProgramInsertPreview | ProgramResizePreview;

export type ProgramChangeLogAction =
  'INSERT' | 'RESIZE' | 'MOVE' | 'FREEZE' | 'UNFREEZE' | 'DELETE' | 'UPDATE';

/** Création de la première séquence d'un jour/lieu (ou tête d'une branche rattachée à un repère). */
export interface ProgramSequenceCreatePayload {
  eventDate: string;
  location?: string;
  placeId?: number | null;
  roomId?: number | null;
  title: string;
  startTime: string;
  durationMinutes: number;
  track?: ProgramSequenceTrack;
  visibility?: ProgramSequenceVisibility;
  volunteerTeamId?: number | null;
  notes?: string | null;
  anchorSequenceId?: number | null;
}

/** Champs descriptifs modifiables d'une séquence (les horaires passent par insert/resize). */
export interface ProgramSequenceUpdatePayload {
  title?: string;
  notes?: string | null;
  volunteerTeamId?: number | null;
  minDurationMinutes?: number | null;
  minMarginMinutes?: number | null;
  missionIds?: number[];
  documentLinks?: ProgramDocumentLink[];
  track?: ProgramSequenceTrack;
  visibility?: ProgramSequenceVisibility;
  /** Lieu du référentiel (null = détacher sans changer la ligne). Un libellé différent déplace la séquence en fin de la ligne du lieu. */
  placeId?: number | null;
  roomId?: number | null;
  /** Trajet lié (créneau « déplacement ») ; null détache le trajet. */
  trajetId?: number | null;
}

export interface ProgramChangeLogEntry {
  id: number;
  action: ProgramChangeLogAction;
  eventDate: string;
  authorUserId: number;
  authorUserName: string | null;
  createdAt: string;
  affectedSequenceIds: number[];
  comment: string | null;
}

/** Fiche événement : séquence + groupes de jeunes concernés. */
export interface ProgramSequenceDetail extends ProgramSequence {
  groupIds: number[];
}

/** Tâche de préparation rattachée à un créneau (échéance relative ou date fixe). */
export interface EventPreparationTask {
  id: number;
  sequenceId: number;
  title: string;
  /** Minutes avant le début du créneau (null si échéance à date fixe). */
  dueOffsetMinutes: number | null;
  /** Date fixe YYYY-MM-DD (null si échéance relative). */
  dueDate: string | null;
  responsible: string | null;
  isDone: boolean;
  doneAt: string | null;
  createdAt: string;
}

export interface EventTaskCreatePayload {
  title: string;
  dueOffsetMinutes?: number | null;
  dueDate?: string | null;
  responsible?: string | null;
}

export interface EventTaskUpdatePayload {
  title?: string;
  dueOffsetMinutes?: number | null;
  dueDate?: string | null;
  responsible?: string | null;
  isDone?: boolean;
}

export interface DashboardTodoShift {
  shiftId: number;
  missionTitle: string;
  missionId: number;
  startAt: string;
  endAt: string;
  location: string | null;
  capacity: number | null;
  activeCount: number;
  confirmedCount: number;
}

export interface DashboardTodoList {
  mandatoryIncomplete: DashboardTodoMission[];
  unstarted: DashboardTodoShift[];
  withoutConfirmedStaff: DashboardTodoShift[];
  optionalIncomplete: DashboardTodoMission[];
}

export interface DashboardTimelineShift {
  shiftId: number;
  missionId: number;
  missionTitle: string;
  teamName: string | null;
  startAt: string;
  endAt: string;
  status: string;
  capacity: number | null;
  activeCount: number;
  confirmedCount: number;
}

export interface DashboardTimelinePlace {
  location: string;
  shifts: DashboardTimelineShift[];
}

export interface DashboardTimeline {
  date: string;
  places: DashboardTimelinePlace[];
}

// ── Répartition bénévoles → équipes de rassemblement (benevoles/repartition) ─

export interface RepartitionTeamRow {
  id: number;
  name: string;
  hostingGroupId: number | null;
  hostingGroupName: string | null;
  jeunes: number;
  adultes: number;
  maxSize: number;
  free: number;
}

export interface RepartitionVolunteerRow {
  id: number;
  firstName: string;
  lastName: string;
  mission: string | null;
  poles: string[];
  skills: string[];
  tags: string[];
  teamId: number | null;
  teamName: string | null;
}

// ── Répartition jeunes/animateurs → équipes de rassemblement ────────────────

export interface JeunesRepartitionFilters {
  groups: { id: number; name: string }[];
  cities: string[];
  dioceses: string[];
  ageGroups: MejAgeGroup[];
}

/**
 * Un participant (jeune ou animateur) de la page de répartition.
 * Confidentialité mineurs : lastName vaut toujours null pour un jeune.
 */
export interface JeunesRepartitionParticipantRow {
  id: number;
  type: 'JEUNE' | 'ANIMATEUR';
  firstName: string;
  lastName: string | null;
  age: number | null;
  sex: ParticipantSex | null;
  mejAgeGroup: MejAgeGroup | null;
  groupId: number | null;
  groupName: string | null;
  city: string | null;
  diocese: string | null;
  teamId: number | null;
  teamName: string | null;
}

export interface RepartitionVolunteersResult {
  total: number;
  volunteers: RepartitionVolunteerRow[];
}

export interface RepartitionFilters {
  hostingGroups: { id: number; name: string }[];
  groups: { id: number; name: string }[];
  poles: { id: number; name: string }[];
  tags: string[];
  skills: string[];
}

export interface ApplyRepartitionEntry {
  volunteerId: number;
  teamId: number | null;
}

export interface ApplyRepartitionResult {
  applied: number;
}
export interface JeunesRepartitionParticipantsResult {
  total: number;
  participants: JeunesRepartitionParticipantRow[];
}

export interface JeunesRepartitionTeamRow {
  id: number;
  name: string;
  maxSize: number;
  jeunesCount: number;
  adultesCount: number;
  totalCount: number;
}

export interface BulkCreateTeamsResult {
  created: { id: number; name: string; maxSize: number }[];
}

export type JeunesRepartitionAgeMode = 'tranches' | 'same-age' | 'mixed';
export type JeunesRepartitionSexMode = 'balanced' | 'none' | 'non-mixed';
export type JeunesRepartitionGeoGranularity = 'group' | 'city' | 'diocese';

export interface JeunesRepartitionParams {
  jeunesPerTeam: number;
  adultsPerTeam: number;
  ageMode: JeunesRepartitionAgeMode;
  sexMode: JeunesRepartitionSexMode;
  geoGranularity: JeunesRepartitionGeoGranularity;
  geoMaxPerTeam: number;
  separateAnimators: boolean;
  moveAssigned: boolean;
}

export interface JeunesProposalViolation {
  teamId: number | null;
  participantId: number | null;
  kind: 'geo' | 'animator-origin' | 'capacity';
  message: string;
}

export interface JeunesProposalTeamStat {
  teamId: number;
  jeunes: number;
  adultes: number;
  maxSize: number;
  sexes: Record<string, number>;
  tranches: Record<string, number>;
  origins: Record<string, number>;
}

export interface ProposeJeunesRepartitionResult {
  proposals: { participantId: number; teamId: number }[];
  unplaced: number[];
  violations: JeunesProposalViolation[];
  teamStats: JeunesProposalTeamStat[];
}

export interface ApplyJeunesRepartitionEntry {
  participantId: number;
  teamId: number | null;
}

export interface ApplyJeunesRepartitionResult {
  applied: number;
}

// --- Consignes & documents ---

export type DocumentFileType = 'PDF' | 'DOCX' | 'XLSX' | 'PPTX' | 'OTHER';

export type DocumentVisibility = 'ALL' | 'TEAMS';

export interface DocumentCategory {
  id: number;
  code: string;
  label: string;
  parentId: number | null;
  sortOrder: number;
  isActive: boolean;
}

export interface DocumentLinkTeamRef {
  id: number;
  name: string;
  code: string;
  isActive: boolean;
}

export interface DocumentLink {
  id: number;
  title: string;
  description: string | null;
  url: string;
  fileType: DocumentFileType;
  visibility: DocumentVisibility;
  categoryId: number | null;
  category: { id: number; code: string; label: string } | null;
  teams: DocumentLinkTeamRef[];
  createdByUserId: number | null;
  updatedByUserId: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentLinkPayload {
  title: string;
  description?: string | null;
  url: string;
  fileType?: DocumentFileType;
  categoryId?: number | null;
  visibility: DocumentVisibility;
  teamIds?: number[];
}

export interface DocumentCategoryPayload {
  code: string;
  label: string;
  parentId?: number | null;
  sortOrder?: number;
  isActive?: boolean;
}
export type EventMissionPhase = 'BEFORE' | 'DURING' | 'AFTER';
export interface EventShiftBindingDraft {
  shiftId: number;
  startAnchor: 'START' | 'END';
  endAnchor: 'START' | 'END';
  startOffset: number;
  endOffset: number;
  previousSequenceId: number | null;
}
export interface EventShiftBinding extends EventShiftBindingDraft {
  sequenceId: number;
}
export interface EventMissionTiming {
  phases: { missionId: number; phase: EventMissionPhase }[];
  bindings: EventShiftBinding[];
}
export interface EventShiftTimingDiff {
  shiftId: number;
  missionId: number;
  title: string;
  sequenceId: number;
  before: { startAt: string; endAt: string };
  after: { startAt: string; endAt: string };
}
export interface EventBindingPreview {
  version: string;
  shifts: EventShiftTimingDiff[];
  conflicts: string[];
  previousSequenceId: number | null;
}

export type { FamilySpace, FamilyRules, YouthDossier } from '@mej-allegria/shared';
export interface CateringNeeds {
  notice: string;
  items: { allergen: string; range: string }[];
}

/** Traitement des inscriptions par le staff (liste paginée, historique, assignation). */
export interface RegistrationStaffRow {
  familyId: string;
  youthId: string;
  revision: number;
  firstName: string;
  lastName: string;
  email: string;
  contactName: string;
  state: string;
  dioceseId: string;
  dioceseLabel: string;
  mejAgeGroup: string;
  city: string;
  submittedAt: string | null;
  updatedAt: string;
  signed: number;
  required: number;
  simulation: string;
  correction: string;
  participantId: number | null;
  assignee: string | null;
  openedBy: string | null;
}
export interface RegistrationStaffPage {
  rows: RegistrationStaffRow[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
  counts: Record<string, number>;
  mine: number;
  unassigned: number;
}
export interface RegistrationQuery {
  q?: string;
  state?: string;
  assignee?: string;
  diocese?: string;
  branch?: string;
  incomplete?: string;
  participant?: string;
  sort?: string;
  page?: number;
  pageSize?: number;
}
export interface RegistrationAuditEntry {
  id: number;
  action: string;
  actor: string;
  at: string;
  fromState: string | null;
  toState: string | null;
  detail: string;
}
export interface RegistrationDetail {
  id: string;
  email: string;
  contact: import('@mej-allegria/shared').FamilyContact;
  revision: number;
  youth: import('@mej-allegria/shared').YouthDossier;
}

export type MailingListPolicy = 'team-discussion' | 'moderated-broadcast' | 'copil-broadcast';
export type MailingListAudience =
  | 'only-team'
  | 'team-and-descendants'
  | 'preparation-instance'
  | 'preparation-branch'
  | 'operational-branch'
  | 'all-volunteers';

export interface MailingListReason {
  reason: string;
  count: number;
}

export interface MailingListSyncSummary {
  requested: number;
  processed: number;
  pending: boolean;
  lastResult: string | null;
  lastSyncedAt: string | null;
}

/** Une liste telle que le serveur la calcule : aucune adresse personnelle, seulement des compteurs. */
export interface MailingListOverviewEntry {
  id: number;
  teamId: number;
  teamName: string;
  teamKind: 'COPIL' | 'COMMISSION' | 'SUB_COMMISSION' | 'TEAM';
  parentTeamId: number | null;
  localPart: string;
  address: string | null;
  policy: MailingListPolicy;
  audience: MailingListAudience;
  managerTeamId: number;
  managerTeamName: string;
  includeManagersInAudience: boolean;
  weeklyDigestEnabled: boolean;
  enabled: boolean;
  ready: boolean;
  recipients: number | null;
  managers: number;
  blocked: readonly MailingListReason[];
  excluded: readonly MailingListReason[];
  sync: MailingListSyncSummary;
}

export interface MailingListOverview {
  namespace: {
    ready: boolean;
    mode: string | null;
    domain: string | null;
    instance: string | null;
    error: string | null;
  };
  lists: readonly MailingListOverviewEntry[];
  /** Nœuds classés de l'organigramme qui n'ont pas encore de liste. */
  candidates: readonly {
    teamId: number;
    name: string;
    kind: MailingListOverviewEntry['teamKind'];
    parentTeamId: number | null;
  }[];
  totals: { configured: number; enabled: number; ready: number; blocked: number };
}
