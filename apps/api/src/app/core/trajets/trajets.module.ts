import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { Place, ProgramSequence, Trajet } from '../entities';
import { TrajetsController } from './trajets.controller';
import { TrajetsService } from './trajets.service';

@Module({
  imports: [AuthModule, TypeOrmModule.forFeature([Trajet, Place, ProgramSequence])],
  controllers: [TrajetsController],
  providers: [TrajetsService],
  exports: [TrajetsService],
})
export class TrajetsModule {}
