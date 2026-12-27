import { Column, Entity, PrimaryGeneratedColumn, PrimaryColumn, ManyToOne, JoinColumn, CreateDateColumn, UpdateDateColumn } from 'typeorm';
// Test-only minimum persisted columns, not the full Alegria entities.
@Entity('volunteers') export class Volunteer {
 @PrimaryColumn() id!: number;
 @Column() firstName!: string;
 @Column() lastName!: string;
}
@Entity('volunteer_team_types') export class VolunteerTeamType {
 @PrimaryGeneratedColumn() id!: number;
 @Column({unique:true}) code!: string;
 @Column() label!:string;
 @Column({default:0}) sortOrder!:number;
 @Column({type:'text',nullable:true}) description!:string|null;
 @Column({default:true}) isActive!:boolean;
}
@Entity('volunteer_teams') export class VolunteerTeam {
 @PrimaryGeneratedColumn() id!:number;
 @Column({unique:true}) code!: string;
 @Column() name!: string;
 @Column({type:'text',nullable:true}) description!:string|null;
 @Column({default:true}) isActive!: boolean;
 @Column({type:'int',name:'type_id',nullable:true}) typeId!:number|null;
 @ManyToOne(()=>VolunteerTeamType,{nullable:true}) @JoinColumn({name:'type_id'}) type!:VolunteerTeamType|null;
 @CreateDateColumn() createdAt!: Date;
 @UpdateDateColumn() updatedAt!: Date;
 declare organizationKind: 'COPIL'|'COMMISSION'|'SUB_COMMISSION'|'TEAM'|null;
 declare parentTeamId: number|null;
}
@Entity('volunteer_team_memberships') export class VolunteerTeamMembership {
 @PrimaryGeneratedColumn() id!:number;
 @Column({type:'int',name:'volunteer_id'}) volunteerId!:number;
 @Column({type:'int',name:'volunteer_team_id'}) volunteerTeamId!:number;
 @ManyToOne(()=>Volunteer,{onDelete:'CASCADE'}) @JoinColumn({name:'volunteer_id'}) volunteer!:Volunteer;
 @ManyToOne(()=>VolunteerTeam,{onDelete:'CASCADE'}) @JoinColumn({name:'volunteer_team_id'}) volunteerTeam!:VolunteerTeam;
 @Column({type:'date',nullable:true}) startAt!:string|null;
 @Column({type:'date',nullable:true}) endAt!:string|null;
 @Column({type:'text',nullable:true}) role!:string|null;
 @CreateDateColumn() createdAt!: Date;
 @UpdateDateColumn() updatedAt!: Date;
}
