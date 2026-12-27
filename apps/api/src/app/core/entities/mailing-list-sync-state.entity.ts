import { Column, Entity, JoinColumn, OneToOne, PrimaryColumn } from 'typeorm';
import { MailingList } from './mailing-list.entity';

/**
 * Compteurs de générations par liste : une demande non traitée reste visible, et un
 * arrêt du worker est rattrapé au passage suivant sans rejouer un envoi déjà fait.
 */
@Entity({ name: 'mailing_list_sync_state' })
export class MailingListSyncState {
  @PrimaryColumn({ name: 'list_id', type: 'int' })
  listId!: number;

  @OneToOne(() => MailingList, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'list_id', foreignKeyConstraintName: 'FK_mailing_list_sync_state_list' })
  list!: MailingList;

  @Column({ type: 'bigint', default: 0 })
  requested!: string;

  @Column({ type: 'bigint', default: 0 })
  processed!: string;

  @Column({ name: 'last_result', type: 'varchar', length: 16, nullable: true })
  lastResult!: string | null;

  @Column({ name: 'last_error_code', type: 'varchar', length: 40, nullable: true })
  lastErrorCode!: string | null;

  @Column({ name: 'last_synced_at', type: 'timestamptz', nullable: true })
  lastSyncedAt!: Date | null;
}
