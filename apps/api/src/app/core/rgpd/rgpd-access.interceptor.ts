import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import { RgpdAuditAction, RgpdDataCategory } from '../entities';
import { RgpdAlertsService } from './rgpd-alerts.service';
import { RgpdAuditService } from './rgpd-audit.service';

type AuthenticatedUser = { id: number };

type AccessTarget = {
  action: RgpdAuditAction;
  category: RgpdDataCategory;
  entityType: string;
  entityId: number | null;
  detail: string;
};

type ViewRoute = { pattern: RegExp; category: RgpdDataCategory; entityType: string; detail?: string };

/**
 * Routes dont la lecture est sensible et donc journalisée (les listes ordinaires ne le sont pas).
 * Le groupe de capture est l'identifiant de l'élément. Les routes les plus précises passent en premier.
 */
export const VIEW_ROUTES: ViewRoute[] = [
  { pattern: /^\/participants\/(\d+)\/health$/, category: RgpdDataCategory.SANTE, entityType: 'participant_health' },
  { pattern: /^\/participants\/(\d+)$/, category: RgpdDataCategory.PARTICIPANTS, entityType: 'participants' },
  { pattern: /^\/host-families\/(\d+)$/, category: RgpdDataCategory.FAMILLES_ACCUEIL, entityType: 'host_families' },
  { pattern: /^\/volunteers\/(\d+)$/, category: RgpdDataCategory.BENEVOLES, entityType: 'volunteers' },
  // Santé des jeunes inscrits par les familles (équipe santé) : fiche, PDF, notes, journal, demandes.
  {
    pattern: /^\/family-health\/[^/]+\/youths\/([^/]+)\/pdf$/,
    category: RgpdDataCategory.SANTE,
    entityType: 'family_youth_health',
    detail: 'Téléchargement de la fiche sanitaire (PDF)',
  },
  {
    pattern: /^\/family-health\/[^/]+\/youths\/([^/]+)\/(?:notes|journal|requests)$/,
    category: RgpdDataCategory.SANTE,
    entityType: 'family_youth_health',
    detail: 'Consultation des notes, du journal ou des demandes santé',
  },
  { pattern: /^\/family-health\/[^/]+\/youths\/([^/]+)$/, category: RgpdDataCategory.SANTE, entityType: 'family_youth_health' },
  // Dossiers et pièces des inscriptions de familles (équipe inscriptions).
  {
    pattern: /^\/family-registrations\/[^/]+\/youths\/([^/]+)\/documents\/[^/]+$/,
    category: RgpdDataCategory.PARTICIPANTS,
    entityType: 'family_youth_registration',
    detail: "Téléchargement d'une pièce du dossier",
  },
  {
    pattern: /^\/family-registrations\/[^/]+\/youths\/([^/]+)$/,
    category: RgpdDataCategory.PARTICIPANTS,
    entityType: 'family_youth_registration',
  },
];

/**
 * Journalise les accès en lecture aux données sensibles (fiches détaillées) et les exports
 * de données. Les lectures passent après la réponse : un accès refusé n'est pas un accès.
 */
@Injectable()
export class RgpdAccessInterceptor implements NestInterceptor {
  private readonly logger = new Logger(RgpdAccessInterceptor.name);

  constructor(
    private readonly rgpdAuditService: RgpdAuditService,
    private readonly rgpdAlertsService: RgpdAlertsService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<{
      method: string;
      path: string;
      user?: AuthenticatedUser;
    }>();

    const target = request.method === 'GET' ? this.matchTarget(request.path) : null;

    return next.handle().pipe(
      tap(() => {
        if (!target) return;
        const userId = typeof request.user?.id === 'number' ? request.user.id : null;
        void this.rgpdAuditService
          .recordEvent({ userId, ...target })
          .then((event) => this.rgpdAlertsService.evaluateEvent(event))
          .catch((error: Error) => this.logger.error(`Journal RGPD : accès non enregistré : ${error.message}`));
      }),
    );
  }

  matchTarget(rawPath: string): AccessTarget | null {
    const path = rawPath.replace(/^\/api/, '') || '/';
    if (path.startsWith('/rgpd') || path.startsWith('/auth') || path.startsWith('/public')) {
      return null;
    }

    for (const route of VIEW_ROUTES) {
      const match = route.pattern.exec(path);
      if (match) {
        const entityId = Number(match[1]);
        const baseDetail = route.detail ?? 'Vue détaillée';
        return {
          action: RgpdAuditAction.VIEW,
          category: route.category,
          entityType: route.entityType,
          // Les inscriptions de familles ont des identifiants non numériques : on les écrit dans le détail.
          entityId: Number.isInteger(entityId) ? entityId : null,
          detail: Number.isInteger(entityId) ? baseDetail : `${baseDetail} (réf. ${match[1]})`.slice(0, 300),
        };
      }
    }

    if (path.includes('export')) {
      return {
        action: RgpdAuditAction.EXPORT,
        category: this.categoryOfPath(path),
        entityType: path.split('/').filter(Boolean)[0] ?? 'export',
        entityId: null,
        detail: 'Export de données',
      };
    }

    return null;
  }

  private categoryOfPath(path: string): RgpdDataCategory {
    if (path.includes('health')) return RgpdDataCategory.SANTE;
    if (path.startsWith('/family-health')) return RgpdDataCategory.SANTE;
    if (path.startsWith('/family-registrations') || path.startsWith('/participants')) {
      return RgpdDataCategory.PARTICIPANTS;
    }
    if (path.startsWith('/operational-dashboard')) return RgpdDataCategory.BENEVOLES;
    if (path.startsWith('/host-families')) return RgpdDataCategory.FAMILLES_ACCUEIL;
    if (path.startsWith('/volunteers')) return RgpdDataCategory.BENEVOLES;
    return RgpdDataCategory.AUTRE;
  }
}
