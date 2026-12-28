import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { MailingList } from './mailing-list.entity';
import { Volunteer } from './volunteer.entity';

/** Choix de livraison d'un bénévole pour une liste : immédiate ou récapitulatif. */
@Entity({ name: 'mailing_list_delivery_preferences' })
export class MailingListDeliveryPreference {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'list_id', type: 'int' })
  listId!: number;

  @ManyToOne(() => MailingList, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'list_id', foreignKeyConstraintName: 'FK_mailing_list_preferences_list' })
  list!: MailingList;

  @Column({ name: 'volunteer_id', type: 'int' })
  volunteerId!: number;

  @ManyToOne(() => Volunteer, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'volunteer_id',
    foreignKeyConstraintName: 'FK_mailing_list_preferences_volunteer',
  })
  volunteer!: Volunteer;

  @Column({ type: 'varchar', length: 32 })
  delivery!: string;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
