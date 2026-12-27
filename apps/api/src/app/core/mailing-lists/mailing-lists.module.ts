import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import {
  MailingList,
  MailingListDeliveryPreference,
  MailingListSyncRun,
  MailingListSyncState,
  VolunteerTeam,
} from '../entities';
import { MailingListsController } from './mailing-lists.controller';
import { MailingListsService } from './mailing-lists.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      MailingList,
      MailingListDeliveryPreference,
      MailingListSyncState,
      MailingListSyncRun,
      VolunteerTeam,
    ]),
    AuthModule,
  ],
  controllers: [MailingListsController],
  providers: [MailingListsService],
  exports: [MailingListsService],
})
export class MailingListsModule {}
