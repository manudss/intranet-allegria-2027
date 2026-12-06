import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ProgramChangeLogAction,
  ProgramDocumentLink,
  ProgramSequenceStatus,
  ProgramSequenceTrack,
  ProgramSequenceVisibility,
} from '../entities';

export class InsertSequenceDto {
  @ApiProperty({ example: 'Atelier surprise' })
  title!: string;

  @ApiProperty({ example: 20, minimum: 1, maximum: 1440 })
  durationMinutes!: number;

  @ApiPropertyOptional({ example: 3, nullable: true })
  volunteerTeamId?: number | null;

  @ApiPropertyOptional({
    enum: ProgramSequenceVisibility,
    description: 'PUBLIC = visible sans connexion (grands temps) ; INTERNAL par défaut',
  })
  visibility?: ProgramSequenceVisibility;

  @ApiPropertyOptional({ nullable: true })
  notes?: string | null;

  @ApiPropertyOptional({ example: 10, nullable: true })
  minDurationMinutes?: number | null;

  @ApiPropertyOptional({ example: 5, nullable: true })
  minMarginMinutes?: number | null;

  @ApiPropertyOptional({
    enum: ProgramSequenceTrack,
    description: 'Branche visée : TA, ES ou temps commun (défaut : COMMON)',
  })
  track?: ProgramSequenceTrack;
}

export class InsertSequenceApplyDto extends InsertSequenceDto {
  @ApiProperty({ description: "Version de la chaîne renvoyée par l'aperçu" })
  version!: string;
}

export class ResizeSequenceDto {
  @ApiProperty({ example: 45, minimum: 1, maximum: 1440 })
  durationMinutes!: number;
}

export class ResizeSequenceApplyDto extends ResizeSequenceDto {
  @ApiProperty({ description: "Version de la chaîne renvoyée par l'aperçu" })
  version!: string;
}

export class CreateSequenceDto extends InsertSequenceDto {
  @ApiProperty({ example: '2027-10-31' })
  eventDate!: string;

  @ApiPropertyOptional({ example: 'Grande salle', description: 'Texte libre ; ignoré si placeId est fourni.' })
  location?: string;

  @ApiPropertyOptional({ example: 4, nullable: true, description: 'Lieu du référentiel.' })
  placeId?: number | null;

  @ApiPropertyOptional({ example: 2, nullable: true, description: 'Salle du lieu (facultative).' })
  roomId?: number | null;

  @ApiProperty({ example: '09:00', description: 'Format HH:mm' })
  startTime!: string;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Séquence repère à laquelle rattacher cette branche parallèle',
  })
  anchorSequenceId?: number | null;
}

export class DocumentLinkDto implements ProgramDocumentLink {
  @ApiProperty({ example: 'Run of show' })
  label!: string;

  @ApiProperty({ example: 'https://drive.example.org/run-of-show' })
  url!: string;
}

export class UpdateSequenceDto {
  @ApiPropertyOptional()
  title?: string;

  @ApiPropertyOptional({ nullable: true })
  notes?: string | null;

  @ApiPropertyOptional({ nullable: true })
  volunteerTeamId?: number | null;

  @ApiPropertyOptional({ nullable: true })
  minDurationMinutes?: number | null;

  @ApiPropertyOptional({ nullable: true })
  minMarginMinutes?: number | null;

  @ApiPropertyOptional({ type: [Number] })
  missionIds?: number[];

  @ApiPropertyOptional({ type: [DocumentLinkDto] })
  documentLinks?: DocumentLinkDto[];

  @ApiPropertyOptional({ enum: ProgramSequenceTrack })
  track?: ProgramSequenceTrack;
  @ApiPropertyOptional({ enum: ProgramSequenceVisibility })
  visibility?: ProgramSequenceVisibility;

  @ApiPropertyOptional({
    nullable: true,
    description:
      "Lieu du référentiel. Si son libellé diffère de la ligne d'agenda actuelle, la séquence est déplacée en fin de la ligne du lieu (même règles que la suppression : refus si figée, si des branches parallèles lui sont rattachées ou si elle pilote des horaires bénévoles ; refus si elle chevauche la fin de la ligne cible). null détache le lieu sans changer la ligne ni le libellé.",
  })
  placeId?: number | null;

  @ApiPropertyOptional({ description: 'Avec placeId : ne rien écrire, renvoyer {dryRun, move, from, to} après les mêmes contrôles (refus identiques).' })
  dryRun?: boolean;

  @ApiPropertyOptional({ nullable: true, description: 'Salle du lieu ; omis = conserve la salle si le lieu ne change pas.' })
  roomId?: number | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      "Trajet lié : le créneau devient un déplacement. null détache le trajet. Lier un trajet se combine avec placeId: null (le lieu structuré est détaché, la ligne d'agenda ne change pas).",
  })
  trajetId?: number | null;
}

export class ChangeLogQueryDto {
  @ApiPropertyOptional({ example: '2027-10-31' })
  date?: string;

  @ApiPropertyOptional({
    example: 12,
    description: "Limite le journal aux entrées touchant cette séquence (onglet Historique de la fiche)",
  })
  sequenceId?: number;
}

export class SetSequenceGroupsDto {
  @ApiProperty({
    type: [Number],
    description: 'Identifiants des groupes de rassemblement liés au créneau (remplace la liste)',
  })
  groupIds!: number[];
}

export class CreateTaskDto {
  @ApiProperty({ example: 'Réserver les 12 balises de course' })
  title!: string;

  @ApiPropertyOptional({
    example: 180,
    description: 'Échéance relative : minutes avant le début du créneau (exclusif avec dueDate)',
    nullable: true,
  })
  dueOffsetMinutes?: number | null;

  @ApiPropertyOptional({
    example: '2027-11-01',
    description: 'Échéance à date fixe YYYY-MM-DD (exclusif avec dueOffsetMinutes)',
    nullable: true,
  })
  dueDate?: string | null;

  @ApiPropertyOptional({ example: 'M. Vial', nullable: true })
  responsible?: string | null;
}

export class UpdateTaskDto {
  @ApiPropertyOptional()
  title?: string;

  @ApiPropertyOptional({ nullable: true })
  dueOffsetMinutes?: number | null;

  @ApiPropertyOptional({ nullable: true })
  dueDate?: string | null;

  @ApiPropertyOptional({ nullable: true })
  responsible?: string | null;

  @ApiPropertyOptional()
  isDone?: boolean;
}

export interface EventTaskView {
  id: number;
  sequenceId: number;
  title: string;
  dueOffsetMinutes: number | null;
  dueDate: string | null;
  responsible: string | null;
  isDone: boolean;
  doneAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProgramSequenceDetailView extends ProgramSequenceView {
  groupIds: number[];
}

/** Ligne de la vue jour : la séquence et ses groupes de rassemblement liés. */
export interface ProgramSequenceDayView extends ProgramSequenceView {
  groupIds: number[];
  /** Répartitions de groupes de rassemblement rattachées à ce créneau. */
  gatheringRepartitionIds?: number[];
  gatheringGroupIds?: number[];
}

export interface ProgramSequenceView {
  id: number;
  placeId?: number | null;
  /** Trajet lié (créneau étiqueté « trajet »), null sinon. */
  trajetId?: number | null;
  roomId?: number | null;
  eventDate: string;
  location: string;
  title: string;
  track: ProgramSequenceTrack;
  startTime: string;
  durationMinutes: number;
  endTime: string;
  status: ProgramSequenceStatus;
  visibility: ProgramSequenceVisibility;
  minDurationMinutes: number | null;
  minMarginMinutes: number | null;
  previousSequenceId: number | null;
  anchorSequenceId: number | null;
  volunteerTeamId: number | null;
  volunteerTeamName: string | null;
  missionIds: number[];
  documentLinks: ProgramDocumentLink[];
  notes: string | null;
  frozenByUserId: number | null;
  frozenByUserName: string | null;
  frozenAt: string | null;
}

export interface ProgramChangeLogView {
  id: number;
  action: ProgramChangeLogAction;
  eventDate: string;
  authorUserId: number;
  authorUserName: string | null;
  createdAt: string;
  affectedSequenceIds: number[];
  beforeSnapshot: Record<string, unknown> | null;
  afterSnapshot: Record<string, unknown> | null;
  comment: string | null;
}

export type ProgramRequestUser = { id: number; email: string; roles: string[] };

/** Réponse du PATCH d'une séquence avec `dryRun: true` : simulation sans écriture ni journal. */
export interface SequencePlacePreview {
  dryRun: true;
  /** true : la séquence changerait de ligne d'agenda ; false : seul le lien avec le référentiel serait ajouté. */
  move: boolean;
  from: string;
  to: string;
}
