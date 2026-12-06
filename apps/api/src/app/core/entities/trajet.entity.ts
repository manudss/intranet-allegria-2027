import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { Place } from './place.entity';

/** Avancement d'un trajet : les bénévoles le reconnaissent à pied avant qu'il soit validé. */
export enum TrajetStatus {
  DRAFT = 'DRAFT',
  TO_SCOUT = 'TO_SCOUT',
  VALIDATED = 'VALIDATED',
}

export const TRAJET_STATUS_LABELS: Record<TrajetStatus, string> = {
  [TrajetStatus.DRAFT]: 'Brouillon',
  [TrajetStatus.TO_SCOUT]: 'À reconnaître',
  [TrajetStatus.VALIDATED]: 'Validé',
};

/** Tracé GeoJSON : coordonnées [longitude, latitude]. */
export interface TrajetGeometry {
  type: 'LineString';
  coordinates: [number, number][];
}

/** Point de vigilance posé sur le trajet (traversée, feu, passage étroit). */
export interface TrajetVigilance {
  latitude: number;
  longitude: number;
  label: string;
  note: string | null;
}

/** Poste de bénévoles posé sur le trajet (ex. bloquer une traversée). */
export interface TrajetPost {
  latitude: number;
  longitude: number;
  label: string;
  volunteersNeeded: number;
  instruction: string | null;
}

/**
 * Trajet : déplacement à pied d'un grand groupe entre deux lieux du référentiel.
 * Le tracé est enregistré tel quel (jamais recalculé tout seul). La durée est calculée côté serveur
 * à partir de la longueur du tracé, de l'allure du groupe et de la marge.
 * Un même trajet peut servir à plusieurs créneaux du planning (program_sequences.trajet_id).
 */
@Entity({ name: 'trajets' })
export class Trajet {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: 'varchar', length: 150 })
  name!: string;

  @Column({ name: 'from_place_id', type: 'int' })
  fromPlaceId!: number;

  @ManyToOne(() => Place, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'from_place_id' })
  fromPlace!: Place;

  @Column({ name: 'to_place_id', type: 'int' })
  toPlaceId!: number;

  @ManyToOne(() => Place, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'to_place_id' })
  toPlace!: Place;

  @Column({ type: 'enum', enum: TrajetStatus, enumName: 'trajet_status_enum', default: TrajetStatus.DRAFT })
  status!: TrajetStatus;

  @Column({ type: 'jsonb', nullable: true })
  geometry!: TrajetGeometry | null;

  /**
   * Points de passage éditables quand le tracé est calé sur les rues : la géométrie suit les rues
   * entre eux et est recalculée quand on déplace ou supprime un point. null = tracé à la main
   * (les points de la géométrie sont alors les points éditables).
   */
  @Column({ type: 'jsonb', nullable: true })
  waypoints!: [number, number][] | null;

  /** Étapes écrites, dans l'ordre : « comment aller de l'un à l'autre ». */
  @Column({ type: 'jsonb', default: () => `'[]'` })
  steps!: string[];

  @Column({ type: 'jsonb', default: () => `'[]'` })
  vigilances!: TrajetVigilance[];

  @Column({ type: 'jsonb', default: () => `'[]'` })
  posts!: TrajetPost[];

  @Column({ name: 'walk_speed_kmh', type: 'numeric', precision: 3, scale: 1, default: 3, transformer: { to: (v: number) => v, from: (v: string | null) => (v == null ? 3 : Number(v)) } })
  walkSpeedKmh!: number;

  @Column({ name: 'margin_minutes', type: 'int', default: 10 })
  marginMinutes!: number;

  /** Longueur du tracé en mètres (calculée), null sans tracé. */
  @Column({ name: 'distance_m', type: 'int', nullable: true })
  distanceM!: number | null;

  /** Marche seule, en minutes (calculée), null sans tracé. */
  @Column({ name: 'walk_minutes', type: 'int', nullable: true })
  walkMinutes!: number | null;

  /** Durée à prévoir au planning : marche + marge (calculée), null sans tracé. */
  @Column({ name: 'duration_minutes', type: 'int', nullable: true })
  durationMinutes!: number | null;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;
}
