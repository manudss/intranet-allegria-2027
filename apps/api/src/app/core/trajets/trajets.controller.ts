import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Put, UseGuards, UsePipes, ValidationPipe } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthTokenGuard } from '../auth/auth-token.guard';
import { RoleGuard } from '../auth/role.guard';
import { AccessLevelRequired, AccessModule } from '../auth/access-module.decorator';
import { TrajetsService } from './trajets.service';
import { RoutingService } from './routing.service';
import { RouteDto, SaveTrajetDto } from './trajets.types';

/**
 * Trajets à pied entre deux lieux. Droits du module AGENDA : GET = Voir, PUT = Modifier,
 * POST / DELETE = Gérer. Contrôlé côté serveur par la garde.
 */
@ApiTags('Trajets')
@ApiBearerAuth('bearer')
@UseGuards(AuthTokenGuard, RoleGuard)
@UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
@AccessModule('AGENDA')
@Controller('trajets')
export class TrajetsController {
  constructor(
    private readonly service: TrajetsService,
    private readonly routing: RoutingService,
  ) {}

  @ApiOperation({ summary: 'Liste des trajets, avec le nombre de créneaux liés' })
  @Get()
  list() {
    return this.service.list();
  }

  @ApiOperation({ summary: 'Lieux actifs (nom et GPS) pour choisir le départ et l\'arrivée' })
  @Get('places')
  places() {
    return this.service.placeChoices();
  }

  @ApiOperation({ summary: 'Caler des points de passage sur les rues piétonnes (OSRM, côté serveur, sur clic uniquement). Ne modifie aucun trajet.' })
  @AccessLevelRequired('EDIT')
  @Post('route')
  route(@Body() dto: RouteDto) {
    return this.routing.snap(dto.waypoints);
  }

  @ApiOperation({ summary: 'Un trajet : tracé, étapes, vigilances, créneaux liés' })
  @Get(':id')
  get(@Param('id', ParseIntPipe) id: number) {
    return this.service.get(id);
  }

  @ApiOperation({ summary: 'Créer un trajet (durée calculée du tracé)' })
  @Post()
  create(@Body() dto: SaveTrajetDto) {
    return this.service.create(dto);
  }

  @ApiOperation({ summary: 'Enregistrer un trajet (tracé, étapes, vigilances, allure, marge)' })
  @Put(':id')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: SaveTrajetDto) {
    return this.service.update(id, dto);
  }

  @ApiOperation({ summary: 'Supprimer un trajet (les créneaux liés restent, sans lien)' })
  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.service.remove(id);
  }

  @ApiOperation({ summary: 'Lier un créneau du programme à ce trajet' })
  @Put(':id/sequences/:sequenceId')
  link(@Param('id', ParseIntPipe) id: number, @Param('sequenceId', ParseIntPipe) sequenceId: number) {
    return this.service.linkSequence(id, sequenceId);
  }

  @ApiOperation({ summary: 'Retirer le lien entre un créneau et ce trajet' })
  @Delete(':id/sequences/:sequenceId')
  unlink(@Param('id', ParseIntPipe) id: number, @Param('sequenceId', ParseIntPipe) sequenceId: number) {
    return this.service.unlinkSequence(id, sequenceId);
  }
}
