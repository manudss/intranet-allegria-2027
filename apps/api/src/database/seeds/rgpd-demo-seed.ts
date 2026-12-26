import { demoEmail } from './demo-email';
import { DataSource } from 'typeorm';
import {
  RgpdAlert,
  RgpdAlertSeverity,
  RgpdAlertStatus,
  RgpdAuditAction,
  RgpdAuditEvent,
  RgpdDataCategory,
  User,
} from '../../app/core/entities';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

type SeedEvent = {
  daysAgo: number;
  hourJitter: number;
  userEmail: string;
  action: RgpdAuditAction;
  category: RgpdDataCategory;
  entityType: string;
  entityId: number | null;
  detail: string;
};

/**
 * Journal RGPD de démonstration : activité fictive des derniers 60 jours pour que la page
 * soit vivante en preview. Utilisateurs fictifs du seed (admin, coordination, santé),
 * identifiants d'éléments sans lien avec une personne réelle, aucun contenu de données.
 */
export async function seedRgpdAudit(dataSource: Pick<DataSource, 'getRepository' | 'query'>, users: User[]): Promise<number> {
  const userIdByEmail = new Map(users.map((user) => [user.email, user.id]));
  const userId = (email: string): number | null => userIdByEmail.get(email) ?? null;

  const events: SeedEvent[] = [];
  const scenarios: [RgpdAuditAction, RgpdDataCategory, string, string][] = [
    [RgpdAuditAction.UPDATE, RgpdDataCategory.PARTICIPANTS, 'participants', 'Champs modifiés : adresse, téléphone'],
    [RgpdAuditAction.CREATE, RgpdDataCategory.PARTICIPANTS, 'participants', 'Création'],
    [RgpdAuditAction.VIEW, RgpdDataCategory.SANTE, 'participant_health', 'Vue détaillée'],
    [RgpdAuditAction.UPDATE, RgpdDataCategory.SANTE, 'participant_health', 'Champs modifiés : allergies'],
    [RgpdAuditAction.UPDATE, RgpdDataCategory.BENEVOLES, 'volunteers', 'Champs modifiés : disponibilités'],
    [RgpdAuditAction.VIEW, RgpdDataCategory.BENEVOLES, 'volunteers', 'Vue détaillée'],
    [RgpdAuditAction.VIEW, RgpdDataCategory.FAMILLES_ACCUEIL, 'host_families', 'Vue détaillée'],
    [RgpdAuditAction.UPDATE, RgpdDataCategory.AUTRE, 'program_sequences', 'Champs modifiés : startTime, durationMinutes'],
    [RgpdAuditAction.CREATE, RgpdDataCategory.AUTRE, 'places', 'Création'],
    [RgpdAuditAction.UPDATE, RgpdDataCategory.AUTRE, 'trajets', 'Champs modifiés : steps'],
  ];
  const actorEmails = [demoEmail('coordination'), demoEmail('admin'), demoEmail('sante')];

  // Activité régulière sur 60 jours, déterministe (pas de hasard : reproductible).
  for (let day = 60; day >= 0; day -= 1) {
    const dailyCount = 1 + ((day * 7) % 4);
    for (let i = 0; i < dailyCount; i += 1) {
      const scenario = scenarios[(day * 3 + i * 5) % scenarios.length];
      events.push({
        daysAgo: day,
        hourJitter: (day + i * 3) % 12,
        userEmail: actorEmails[(day + i) % actorEmails.length],
        action: scenario[0],
        category: scenario[1],
        entityType: scenario[2],
        entityId: 1 + ((day * 13 + i * 7) % 120),
        detail: scenario[3],
      });
    }
  }

  // Scénario « alerte rafale » : 11 consultations santé en quelques minutes, hier à 16 h 40.
  for (let i = 0; i < 11; i += 1) {
    events.push({
      daysAgo: 1,
      hourJitter: 0,
      userEmail: demoEmail('sante'),
      action: RgpdAuditAction.VIEW,
      category: RgpdDataCategory.SANTE,
      entityType: 'participant_health',
      entityId: 1200 + i,
      detail: 'Vue détaillée',
    });
  }
  // Scénario « export santé » : avant-hier à 23 h 41 (hors plage habituelle).
  events.push({
    daysAgo: 2,
    hourJitter: 0,
    userEmail: demoEmail('coordination'),
    action: RgpdAuditAction.EXPORT,
    category: RgpdDataCategory.SANTE,
    entityType: 'participant_health',
    entityId: null,
    detail: 'Export de données',
  });

  const now = Date.now();
  const eventRepository = dataSource.getRepository(RgpdAuditEvent);
  const savedEvents = await eventRepository.save(
    events.map((event, index) =>
      eventRepository.create({
        userId: userId(event.userEmail),
        action: event.action,
        category: event.category,
        entityType: event.entityType,
        entityId: event.entityId,
        detail: event.detail,
        createdAt: new Date(now - event.daysAgo * DAY_MS - (event.hourJitter + 8) * HOUR_MS - index * 60000),
      }),
    ),
  );

  const burstEvent = savedEvents.find(
    (event) => event.action === RgpdAuditAction.VIEW && event.entityType === 'participant_health' && event.entityId === 1205,
  );
  const exportEvent = savedEvents.find((event) => event.action === RgpdAuditAction.EXPORT);

  const alertRepository = dataSource.getRepository(RgpdAlert);
  await alertRepository.save([
    alertRepository.create({
      rule: 'SENSITIVE_BURST',
      severity: RgpdAlertSeverity.CRITICAL,
      status: RgpdAlertStatus.OPEN,
      message: '11 consultations de dossiers santé en 10 minutes',
      userId: userId(demoEmail('sante')),
      eventId: burstEvent?.id ?? null,
      createdAt: new Date(now - DAY_MS - 7 * HOUR_MS),
    }),
    alertRepository.create({
      rule: 'SENSITIVE_EXPORT',
      severity: RgpdAlertSeverity.CRITICAL,
      status: RgpdAlertStatus.OPEN,
      message: 'Export de données santé',
      userId: userId(demoEmail('coordination')),
      eventId: exportEvent?.id ?? null,
      createdAt: new Date(now - 2 * DAY_MS),
    }),
    alertRepository.create({
      rule: 'OFF_HOURS',
      severity: RgpdAlertSeverity.WARNING,
      status: RgpdAlertStatus.RESOLVED,
      message: 'Accès à des données sensibles hors plage habituelle (23 h - 6 h)',
      userId: userId(demoEmail('admin')),
      eventId: null,
      createdAt: new Date(now - 5 * DAY_MS),
    }),
  ]);

  return savedEvents.length;
}
