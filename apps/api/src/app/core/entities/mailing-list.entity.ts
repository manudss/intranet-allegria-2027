import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { VolunteerTeam } from './volunteer-team.entity';

/** Configuration d'une liste de diffusion, une ligne par alias géré. */
@Entity({ name: 'mailing_lists' })
export class MailingList {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'team_id', type: 'int' })
  teamId!: number;

  @ManyToOne(() => VolunteerTeam, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'team_id', foreignKeyConstraintName: 'FK_mailing_lists_team' })
  team!: VolunteerTeam;

  /** Partie locale de l'alias, stable : un renommage du nœud ne la change pas. */
  @Column({ name: 'local_part', type: 'varchar', length: 48 })
  localPart!: string;

  @Column({ type: 'varchar', length: 32 })
  policy!: string;

  @Column({ type: 'varchar', length: 32 })
  audience!: string;

  @Column({ name: 'manager_team_id', type: 'int' })
  managerTeamId!: number;

  @ManyToOne(() => VolunteerTeam, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'manager_team_id', foreignKeyConstraintName: 'FK_mailing_lists_manager_team' })
  managerTeam!: VolunteerTeam;

  @Column({ name: 'include_managers_in_audience', type: 'boolean', default: true })
  includeManagersInAudience!: boolean;

  @Column({ name: 'weekly_digest_enabled', type: 'boolean', default: false })
  weeklyDigestEnabled!: boolean;

  /** Ouverture de l'envoi, séparée de la configuration et de la synchronisation. */
  @Column({ type: 'boolean', default: false })
  enabled!: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
