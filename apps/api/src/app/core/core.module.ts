import { MAILMAN_FIXTURE_SOCKET, MAILMAN_FIXTURE_SOCKET_PATH, MailmanFixtureController } from './mailing-lists/mailman-fixture.controller';
import { FamilyRegistrationModule } from './family-registration/family-registration.module';
import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module';
import { AssignmentsModule } from './assignments/assignments.module';
import { GroupsModule } from './groups/groups.module';
import { HostFamiliesModule } from './host-families/host-families.module';
import { HostingPlacementModule } from './hosting-placement/hosting-placement.module';
import { ParticipantHealthModule } from './participant-health/participant-health.module';
import { ParticipantsModule } from './participants/participants.module';
import { VolunteerSkillsModule } from './volunteer-skills/volunteer-skills.module';
import { VolunteerTeamsModule } from './volunteer-teams/volunteer-teams.module';
import { AccessRightsModule } from './access-rights/access-rights.module';
import { TeamParticipantsModule } from './team-participants/team-participants.module';
import { TeamBenevolesModule } from './team-benevoles/team-benevoles.module';
import { TeamsModule } from './teams/teams.module';
import { VolunteersModule } from './volunteers/volunteers.module';
import { VolunteerMissionsModule } from './volunteer-missions/volunteer-missions.module';
import { VolunteerShiftAssignmentsModule } from './volunteer-shift-assignments/volunteer-shift-assignments.module';
import { VolunteerAuditLogsModule } from './volunteer-audit-logs/volunteer-audit-logs.module';
import { RgpdModule } from './rgpd/rgpd.module';
import { OperationalDashboardModule } from './operational-dashboard/operational-dashboard.module';
import { PublicRegistrationsModule } from './public-registrations/public-registrations.module';
import { ProgramModule } from './program/program.module';
import { HomeModule } from './home/home.module';
import { MySpaceModule } from './my-space/my-space.module';
import { VolunteerHostingModule } from './volunteer-hosting/volunteer-hosting.module';
import { JeunesRepartitionModule } from './jeunes-repartition/jeunes-repartition.module';
import { GatheringGroupsModule } from './gathering-groups/gathering-groups.module';
import { PlacesModule } from './places/places.module';
import { TrajetsModule } from './trajets/trajets.module';
import { AccessControlModule } from './access-control/access-control.module';
import { DocumentLibraryModule } from './document-library/document-library.module';
import { DelegationsModule } from './delegations/delegations.module';
import { GatheringTransportsModule } from './gathering-transports/gathering-transports.module';

@Module({
  controllers: [MailmanFixtureController],
  providers: [{ provide: MAILMAN_FIXTURE_SOCKET, useValue: MAILMAN_FIXTURE_SOCKET_PATH }],
  imports: [
    AuthModule,
    HomeModule,
    FamilyRegistrationModule,
    GroupsModule,
    ParticipantsModule,
    TeamsModule,
    TeamParticipantsModule,
    TeamBenevolesModule,
    VolunteersModule,
    VolunteerTeamsModule,
    AccessRightsModule,
    VolunteerMissionsModule,
    VolunteerShiftAssignmentsModule,
    VolunteerAuditLogsModule,
    RgpdModule,
    VolunteerSkillsModule,
    HostFamiliesModule,
    AssignmentsModule,
    HostingPlacementModule,
    ParticipantHealthModule,
    OperationalDashboardModule,
    PublicRegistrationsModule,
    ProgramModule,
    MySpaceModule,
    VolunteerHostingModule,
    JeunesRepartitionModule,
    GatheringGroupsModule,
    PlacesModule,
    TrajetsModule,
    AccessControlModule,
    DocumentLibraryModule,
    DelegationsModule,
    GatheringTransportsModule,
  ],
})
export class CoreModule {}
