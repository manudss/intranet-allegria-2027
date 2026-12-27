import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** Demande globale : synchronisation courante ou reconstruction complète (« tout recréer »). */
@Entity({ name: 'mailing_list_sync_runs' })
export class MailingListSyncRun {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: 'varchar', length: 16 })
  mode!: string;

  @Column({ type: 'varchar', length: 16, default: 'pending' })
  status!: string;

  @CreateDateColumn({ name: 'requested_at', type: 'timestamptz' })
  requestedAt!: Date;

  @Column({ name: 'started_at', type: 'timestamptz', nullable: true })
  startedAt!: Date | null;

  @Column({ name: 'finished_at', type: 'timestamptz', nullable: true })
  finishedAt!: Date | null;

  @Column({ name: 'lists_total', type: 'int', default: 0 })
  listsTotal!: number;

  @Column({ name: 'lists_done', type: 'int', default: 0 })
  listsDone!: number;

  @Column({ name: 'error_code', type: 'varchar', length: 40, nullable: true })
  errorCode!: string | null;
}
