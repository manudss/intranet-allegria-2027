import {
  Body,
  Controller,
  Get,
  Logger,
  Header,
  NotFoundException,
  Param,
  ParseIntPipe,
  Patch,
  Req,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AccessModule } from '../auth/access-module.decorator';
import { AuthTokenGuard } from '../auth/auth-token.guard';
import { RoleGuard } from '../auth/role.guard';
import { RgpdAuditAction, RgpdDataCategory } from '../entities';
import { RgpdAlertsService } from './rgpd-alerts.service';
import { RgpdAuditService, RGPD_RETENTION_NOTE } from './rgpd-audit.service';
import { RgpdStatsService } from './rgpd-stats.service';
import {
  ListRgpdAlertsQueryDto,
  RgpdStatsWindowQueryDto,
  SearchRgpdEventsQueryDto,
  UpdateRgpdAlertDto,
} from './rgpd.types';

type AuthenticatedRequest = { user?: { id: number } };

@ApiTags('RGPD')
@ApiBearerAuth('bearer')
@UseGuards(AuthTokenGuard, RoleGuard)
@Controller('rgpd')
export class RgpdController {
  private readonly logger = new Logger(RgpdController.name);

  constructor(
    private readonly rgpdAuditService: RgpdAuditService,
    private readonly rgpdAlertsService: RgpdAlertsService,
    private readonly rgpdStatsService: RgpdStatsService,
  ) {}

  @ApiOperation({ summary: 'Configuration et durée de conservation du journal RGPD' })
  @AccessModule('AUDIT')
  @Get('config')
  getConfig() {
    return {
      retentionNote: RGPD_RETENTION_NOTE,
      recommendation: 'Recommandation CNIL sur la journalisation : 6 mois à 1 an',
      recommendationUrl:
        'https://www.cnil.fr/fr/la-cnil-publie-une-recommandation-relative-aux-mesures-de-journalisation',
    };
  }

  @ApiOperation({ summary: 'Personnes présentes dans le journal (filtre utilisateur)' })
  @AccessModule('AUDIT')
  @Get('users')
  listUsers() {
    return this.rgpdAuditService.listActors();
  }

  @ApiOperation({ summary: 'Rechercher dans le journal de traçabilité RGPD' })
  @AccessModule('AUDIT')
  @Get('events')
  search(@Query() query: SearchRgpdEventsQueryDto) {
    return this.rgpdAuditService.search(query);
  }

  @ApiOperation({ summary: 'Exporter le journal filtré en CSV (tracé lui-même)' })
  @AccessModule('AUDIT')
  @Get('events/export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async exportCsv(@Query() query: SearchRgpdEventsQueryDto, @Req() request: AuthenticatedRequest) {
    // L'export du journal est journalisé comme tout export de données.
    const csv = await this.rgpdAuditService.exportCsv(query);
    void this.rgpdAuditService
      .recordEvent({
        userId: typeof request.user?.id === 'number' ? request.user.id : null,
        action: RgpdAuditAction.EXPORT,
        category: RgpdDataCategory.AUTRE,
        entityType: 'rgpd_audit_events',
        entityId: null,
        detail: 'Export du journal RGPD (CSV)',
      })
      .catch((error: Error) => this.logger.error(`Journal RGPD : export non enregistré : ${error.message}`));
    return csv;
  }

  @ApiOperation({ summary: 'Lister les alertes RGPD' })
  @AccessModule('AUDIT')
  @Get('alerts')
  listAlerts(@Query() query: ListRgpdAlertsQueryDto) {
    return this.rgpdAlertsService.list(query);
  }

  @ApiOperation({ summary: "Changer le statut d'une alerte RGPD" })
  @AccessModule('AUDIT')
  @Patch('alerts/:id')
  async updateAlert(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateRgpdAlertDto,
    @Req() request: AuthenticatedRequest,
  ) {
    const alert = await this.rgpdAlertsService.updateStatus(id, dto);
    if (!alert) throw new NotFoundException('Alerte introuvable');
    // Qui a traité l'alerte, et comment : tracé comme toute autre action sur les données de contrôle.
    void this.rgpdAuditService
      .recordEvent({
        userId: typeof request.user?.id === 'number' ? request.user.id : null,
        action: RgpdAuditAction.UPDATE,
        category: RgpdDataCategory.AUTRE,
        entityType: 'rgpd_alerts',
        entityId: alert.id,
        detail: `Alerte « ${alert.message} » : statut ${dto.status}`,
      })
      .catch((error: Error) => this.logger.error(`Journal RGPD : statut d'alerte non enregistré : ${error.message}`));
    return alert;
  }

  @ApiOperation({ summary: 'Chiffres clés des 7 derniers jours' })
  @AccessModule('AUDIT')
  @Get('stats/summary')
  summary() {
    return this.rgpdStatsService.summary();
  }

  @ApiOperation({ summary: 'Événements par jour' })
  @AccessModule('AUDIT')
  @Get('stats/by-day')
  byDay(@Query() query: RgpdStatsWindowQueryDto) {
    return this.rgpdStatsService.byDay(query);
  }

  @ApiOperation({ summary: 'Activité quotidienne sur 12 mois (heatmap)' })
  @AccessModule('AUDIT')
  @Get('stats/heatmap')
  heatmap() {
    return this.rgpdStatsService.heatmap();
  }

  @ApiOperation({ summary: 'Répartition par type et par catégorie' })
  @AccessModule('AUDIT')
  @Get('stats/distribution')
  distribution(@Query() query: RgpdStatsWindowQueryDto) {
    return this.rgpdStatsService.distribution(query);
  }
}
