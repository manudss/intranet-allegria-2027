import {
  Column,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { ParticipantHealth } from './participant-health.entity';
import { UserRole } from './user-role.entity';
import { Volunteer } from './volunteer.entity';
import { VolunteerShiftAssignment } from './volunteer-shift-assignment.entity';

@Entity({ name: 'users' })
export class User {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: 'varchar', length: 255, unique: true })
  email!: string;

  @Column({ name: 'neon_auth_id', type: 'varchar', length: 128, unique: true, nullable: true })
  neonAuthId!: string | null;

  @Column({ type: 'boolean', default: true })
  isActive!: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;

  @OneToMany(() => Volunteer, (volunteer) => volunteer.user)
  volunteerProfiles!: Volunteer[];

  @OneToMany(() => UserRole, (userRole) => userRole.user)
  userRoles!: UserRole[];

  @OneToMany(() => ParticipantHealth, (health) => health.lastUpdatedBy)
  healthUpdates!: ParticipantHealth[];

  @OneToMany(() => VolunteerShiftAssignment, (assignment) => assignment.assignedByUser)
  shiftAssignmentsCreated!: VolunteerShiftAssignment[];
}
