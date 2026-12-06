import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { Place, ProgramSequence, Trajet } from '../entities';
import { TrajetsController } from './trajets.controller';
import { RoutingService } from './routing.service';
import { TrajetsService } from './trajets.service';

@Module({
  imports: [AuthModule, TypeOrmModule.forFeature([Trajet, Place, ProgramSequence])],
  controllers: [TrajetsController],
  providers: [TrajetsService, RoutingService],
  exports: [TrajetsService],
})
export class TrajetsModule {}
