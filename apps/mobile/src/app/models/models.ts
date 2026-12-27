// Modèles consommés par l'app mobile (sous-ensemble des modèles de l'intranet).

export interface User {
  id: number;
  email: string;
  roles: string[];
  /** Adresse validée par le fournisseur : le bandeau la demande, l'accès n'en dépend pas. */
  emailVerified?: boolean;
  isActive?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface LoginCredentials {
  email: string;
  password: string;
}

export interface AuthMethods {
  password: boolean;
  magicLink: boolean;
  passwordReset: boolean;
  google: boolean;
  emailVerification: boolean;
}

export interface LoginResponse {
  user: User;
}

// ─── Programme (lecture seule) ───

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

export interface ProgramSequence {
  id: number;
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
  volunteerTeamId: number | null;
  volunteerTeamName: string | null;
  notes: string | null;
  /** Trajet lié quand le créneau est un déplacement ; null sinon. */
  trajetId?: number | null;
}

export interface TrajetVigilance {
  latitude: number;
  longitude: number;
  label: string;
  note: string | null;
}

export interface TrajetPost {
  latitude: number;
  longitude: number;
  label: string;
  volunteersNeeded: number;
  instruction: string | null;
}

/** Trajet à pied entre deux lieux (GET /api/trajets/:id). */
export interface TrajetItem {
  id: number;
  name: string;
  status: string;
  fromPlaceId: number;
  fromPlaceName: string | null;
  toPlaceId: number;
  toPlaceName: string | null;
  geometry: { type: 'LineString'; coordinates: [number, number][] } | null;
  steps: string[];
  vigilances: TrajetVigilance[];
  posts: TrajetPost[];
  walkSpeedKmh: number;
  marginMinutes: number;
  distanceM: number | null;
  walkMinutes: number | null;
  durationMinutes: number | null;
  notes: string | null;
}

export interface ProgramDay {
  date: string;
  sequences: ProgramSequence[];
}

export interface ProgramChangeLogEntry {
  id: number;
  action: string;
  eventDate: string;
  authorUserId: number;
  authorUserName: string | null;
  createdAt: string;
  affectedSequenceIds: number[];
  comment: string | null;
}

// ─── Mon espace (bénévole connecté) ───

export interface VolunteerSkill {
  id: number;
  skill: string;
}

export interface VolunteerTag {
  id: number;
  value: string;
}

export interface Volunteer {
  id: number;
  firstName: string;
  lastName: string;
  phone: string | null;
  email: string | null;
  team: string | null;
  isGroupLeader: boolean;
  notes: string | null;
  skills?: VolunteerSkill[];
  tags?: VolunteerTag[];
}

/** Payload de mise à jour du profil par le bénévole (liste blanche côté API). */
export interface UpdateMyVolunteerPayload {
  phone?: string | null;
  email?: string | null;
}

export type ShiftAssignmentStatus = 'PROVISIONAL' | 'CONFIRMED' | 'CANCELLED';

export interface VolunteerMission {
  id: number;
  title: string;
  description: string | null;
  location: string | null;
  volunteerTeam?: VolunteerTeam | null;
  responsibleVolunteer?: { id: number; firstName: string; lastName: string } | null;
}

export interface VolunteerShift {
  id: number;
  startAt: string;
  endAt: string;
  location: string | null;
  mission: VolunteerMission;
}

export interface ShiftAssignment {
  id: number;
  status: ShiftAssignmentStatus;
  notes: string | null;
  shift: VolunteerShift;
}

export interface VolunteerTeam {
  id: number;
  name: string;
  code: string;
  description: string | null;
}

export interface TeamMembership {
  id: number;
  role: string | null;
  startAt: string | null;
  endAt: string | null;
  volunteerTeam: VolunteerTeam;
}

/** Équipier d'une équipe opérationnelle (coordonnées visibles au sein de l'équipe). */
export interface Teammate {
  id: number;
  role: string | null;
  volunteer: {
    id: number;
    firstName: string;
    lastName: string;
    phone: string | null;
    email: string | null;
  };
}

/**
 * Logement du bénévole : rattaché à une équipe de jeunes existante,
 * il dort avec eux. Les jeunes sont exposés au minimum (prénom uniquement).
 */
export interface VolunteerHosting {
  id: number;
  room: string | null;
  notes: string | null;
  startAt: string | null;
  endAt: string | null;
  team: { id: number; name: string };
  animators: { id: number; firstName: string; lastName: string; role: 'PRIMARY' | 'SECONDARY'; phone: string | null }[];
  youths: { firstName: string }[];
  hostFamilies: {
    id: number;
    familyName: string;
    address: string;
    postalCode: string;
    city: string;
    phone: string | null;
  }[];
}
