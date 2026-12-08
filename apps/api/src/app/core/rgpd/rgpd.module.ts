import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { RgpdAlert, RgpdAuditEvent, User } from '../entities';
import { VolunteerAuditLogsModule } from '../volunteer-audit-logs/volunteer-audit-logs.module';
import { RgpdAccessInterceptor } from './rgpd-access.interceptor';
import { RgpdAlertsService } from './rgpd-alerts.service';
import { RgpdAuditService } from './rgpd-audit.service';
import { RgpdStatsService } from './rgpd-stats.service';
import { RgpdSubscriber } from './rgpd.subscriber';
import { RgpdController } from './rgpd.controller';

@Module({
  imports: [TypeOrmModule.forFeature([RgpdAuditEvent, RgpdAlert, User]), AuthModule, VolunteerAuditLogsModule],
  controllers: [RgpdController],
  providers: [
    RgpdAuditService,
    RgpdAlertsService,
    RgpdStatsService,
    RgpdSubscriber,
    {
      provide: APP_INTERCEPTOR,
      useClass: RgpdAccessInterceptor,
    },
  ],
  exports: [RgpdAuditService],
})
export class RgpdModule {}
