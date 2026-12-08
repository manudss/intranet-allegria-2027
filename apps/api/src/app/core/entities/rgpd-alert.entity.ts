import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { User } from './user.entity';
import { RgpdAuditEvent } from './rgpd-audit-event.entity';
import { RgpdAlertSeverity, RgpdAlertStatus } from './rgpd-alert.enums';

/**
 * Alerte automatique du dispositif RGPD (volume inhabituel, export sensible,
 * horaire atypique). L'alerte survit à la purge du journal : le lien vers
 * l'événement déclencheur saute avec lui (ON DELETE SET NULL).
 */
@Entity({ name: 'rgpd_alerts' })
export class RgpdAlert {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: 'varchar', length: 50 })
  rule!: string;

  @Column({ type: 'enum', enum: RgpdAlertSeverity, enumName: 'rgpd_alert_severity_enum' })
  severity!: RgpdAlertSeverity;

  @Index()
  @Column({
    type: 'enum',
    enum: RgpdAlertStatus,
    enumName: 'rgpd_alert_status_enum',
    default: RgpdAlertStatus.OPEN,
  })
  status!: RgpdAlertStatus;

  @Column({ type: 'varchar', length: 300 })
  message!: string;

  @Column({ name: 'user_id', type: 'int', nullable: true })
  userId!: number | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'user_id' })
  user!: User | null;

  @Column({ name: 'event_id', type: 'int', nullable: true })
  eventId!: number | null;

  @ManyToOne(() => RgpdAuditEvent, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'event_id' })
  event!: RgpdAuditEvent | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;
}
