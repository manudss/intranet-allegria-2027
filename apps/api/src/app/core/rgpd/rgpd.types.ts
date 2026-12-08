import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RgpdAlertStatus, RgpdAuditAction, RgpdDataCategory } from '../entities';

export class SearchRgpdEventsQueryDto {
  @ApiPropertyOptional({ example: 20, minimum: 1, maximum: 100 })
  limit?: number | string;

  @ApiPropertyOptional({ example: 0, minimum: 0 })
  offset?: number | string;

  @ApiPropertyOptional({ example: 12 })
  userId?: number | string;

  @ApiPropertyOptional({ enum: RgpdAuditAction })
  action?: RgpdAuditAction;

  @ApiPropertyOptional({ enum: RgpdDataCategory })
  category?: RgpdDataCategory;

  @ApiPropertyOptional({ example: 'participants' })
  entityType?: string;

  @ApiPropertyOptional({ example: 1284 })
  entityId?: number | string;

  @ApiPropertyOptional({ example: '2027-07-20T00:00:00.000Z' })
  from?: string;

  @ApiPropertyOptional({ example: '2027-07-27T23:59:59.999Z' })
  to?: string;

  @ApiPropertyOptional({ example: 'dossier' })
  q?: string;
}

export class UpdateRgpdAlertDto {
  @ApiProperty({ enum: RgpdAlertStatus })
  status!: RgpdAlertStatus;
}

export class ListRgpdAlertsQueryDto {
  @ApiPropertyOptional({ enum: RgpdAlertStatus })
  status?: RgpdAlertStatus;

  @ApiPropertyOptional({ example: 50, minimum: 1, maximum: 200 })
  limit?: number | string;

  @ApiPropertyOptional({ example: 0, minimum: 0 })
  offset?: number | string;
}

export class RgpdStatsWindowQueryDto {
  @ApiPropertyOptional({ example: '2027-07-20' })
  from?: string;

  @ApiPropertyOptional({ example: '2027-07-27' })
  to?: string;
}
