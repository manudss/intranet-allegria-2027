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
import { RgpdAuditAction } from './rgpd-audit-action.enum';
import { RgpdDataCategory } from './rgpd-data-category.enum';

/**
 * Une ligne du journal de traçabilité RGPD. Par minimisation, la ligne ne contient
 * jamais le contenu des données (aucune valeur de dossier santé, aucune donnée
 * personnelle du traitement principal) : seulement qui, quand, quelle action,
 * sur quelle catégorie de données et quel élément (type + identifiant technique),
 * plus un détail descriptif court (noms de champs modifiés, jamais leurs valeurs).
 * Le lien vers l'utilisateur saute si le compte est supprimé (ON DELETE SET NULL) :
 * la ligne reste, l'identité disparaît avec le compte.
 */
@Entity({ name: 'rgpd_audit_events' })
export class RgpdAuditEvent {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index()
  @Column({ name: 'user_id', type: 'int', nullable: true })
  userId!: number | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'user_id' })
  user!: User | null;

  @Column({ type: 'enum', enum: RgpdAuditAction, enumName: 'rgpd_audit_action_enum' })
  action!: RgpdAuditAction;

  @Index()
  @Column({ type: 'enum', enum: RgpdDataCategory, enumName: 'rgpd_data_category_enum' })
  category!: RgpdDataCategory;

  @Column({ type: 'varchar', length: 100 })
  entityType!: string;

  @Column({ type: 'int', nullable: true })
  entityId!: number | null;

  @Column({ type: 'varchar', length: 300, nullable: true })
  detail!: string | null;

  @Index()
  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;
}
