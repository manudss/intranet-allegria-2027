import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { GatheringCar } from './gathering-car.entity';

/** Arrêt ordonné d'un car du rassemblement : lieu en texte libre et heure de passage facultative. */
@Entity('gathering_car_stops')
export class GatheringCarStop {
  @PrimaryGeneratedColumn() id: number;

  @ManyToOne(() => GatheringCar, (car) => car.stops, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'car_id' }) car: GatheringCar;

  @Column({ type: 'int' }) orderIndex: number;

  /** Texte affiché de l'arrêt : libre, ou « Lieu » / « Lieu · Salle » aligné sur le lieu du référentiel rattaché. */
  @Column({ type: 'varchar', length: 200 }) label: string;

  /** Lieu du référentiel (facultatif). Un arrêt en texte libre n'est jamais rattaché automatiquement. */
  @Column({ name: 'place_id', type: 'int', nullable: true }) placeId: number | null;

  /** Salle facultative : doit appartenir au lieu (clé composée en base). */
  @Column({ name: 'room_id', type: 'int', nullable: true }) roomId: number | null;

  /** Heure de passage au format HH:mm (texte, sans fuseau) ; null = non précisée. */
  @Column({ type: 'varchar', length: 5, nullable: true }) time: string | null;
}
