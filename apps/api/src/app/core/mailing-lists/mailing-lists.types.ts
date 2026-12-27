import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { LIST_AUDIENCES, LIST_POLICIES } from './mailing-list-catalog';

export class CreateMailingListDto {
  @ApiProperty({ example: 12, description: "Nœud d'organigramme porteur de la liste" })
  teamId!: number;

  @ApiPropertyOptional({ example: 'alegria-logistique-transport' })
  localPart?: string;

  @ApiPropertyOptional({ enum: LIST_POLICIES })
  policy?: string;

  @ApiPropertyOptional({ enum: LIST_AUDIENCES })
  audience?: string;

  @ApiPropertyOptional({ example: 11, description: 'Nœud gestionnaire (lui-même ou un ancêtre)' })
  managerTeamId?: number;

  @ApiPropertyOptional({ example: true })
  includeManagersInAudience?: boolean;

  @ApiPropertyOptional({ example: false })
  weeklyDigestEnabled?: boolean;
}

export class UpdateMailingListDto {
  @ApiPropertyOptional({ enum: LIST_POLICIES })
  policy?: string;

  @ApiPropertyOptional({ enum: LIST_AUDIENCES })
  audience?: string;

  @ApiPropertyOptional({ example: true })
  includeManagersInAudience?: boolean;

  @ApiPropertyOptional({ example: false })
  weeklyDigestEnabled?: boolean;
}

export class SetMailingListActivationDto {
  @ApiProperty({ example: true, description: "Ouvre ou ferme l'envoi de la liste" })
  enabled!: boolean;
}

export interface MailingListBlockedReason {
  reason: string;
  count: number;
}

export interface MailingListSyncSummary {
  requested: number;
  processed: number;
  pending: boolean;
  lastResult: string | null;
  lastSyncedAt: string | null;
}

export interface MailingListOverviewEntry {
  id: number;
  teamId: number;
  teamName: string;
  teamKind: 'COPIL' | 'COMMISSION' | 'SUB_COMMISSION' | 'TEAM';
  parentTeamId: number | null;
  localPart: string;
  /** Null quand l'espace d'adresses de l'environnement n'est pas configuré. */
  address: string | null;
  policy: string;
  audience: string;
  managerTeamId: number;
  managerTeamName: string;
  includeManagersInAudience: boolean;
  weeklyDigestEnabled: boolean;
  enabled: boolean;
  ready: boolean;
  recipients: number | null;
  managers: number;
  blocked: MailingListBlockedReason[];
  /** Membres écartés de l'envoi, par exemple sans compte à adresse confirmée. */
  excluded: MailingListBlockedReason[];
  sync: MailingListSyncSummary;
}

export interface MailingListOverview {
  namespace: {
    ready: boolean;
    mode: string | null;
    domain: string | null;
    instance: string | null;
    error: string | null;
  };
  lists: MailingListOverviewEntry[];
  /** Noeuds classes de l'organigramme qui n'ont pas encore de liste. */
  candidates: { teamId: number; name: string; kind: string; parentTeamId: number | null }[];
  totals: { configured: number; enabled: number; ready: number; blocked: number };
}
