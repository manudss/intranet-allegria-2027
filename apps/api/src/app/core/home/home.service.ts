import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AccessRightsService } from '../access-rights/access-rights.service';
import { LEVEL_RANK } from '../access-rights/access-modules';

import { HOME_CONFIG, daysUntil } from './home.config';
import { isDurableAuthCanary, isDurableSignupAddress } from '../auth/ovh-durable-auth';

export type HomeTask = { key: string; label: string; count: number; path: string };
export type HomeKpi = { key: string; label: string; value: number; target?: number; hint?: string; path: string };
export type HomeFeedItem = { key: string; kind: string; label: string; at: string; path: string };
export type HomeHousing = {
  offered: { total: number; family: number; collective: number };
  needs: { total: number; youth: number; animators: number; volunteers: number };
  placed: { youth: number; animators: number; volunteers: number };
};
export type HomeGatheringGroup = { id: number; name: string; category: string; persons: number; capacity: number };
export type HomeGathering = {
  teamsTotal: number;
  teamsComplete: number;
  teamsWithoutGroup: number;
  groups: HomeGatheringGroup[];
};
export type HomeEvent = { id: number; title: string; eventDate: string; startTime: string; location: string | null };
export type HomeData = {
  name: string | null;
  event: { openDate: string; daysLeft: number };
  tasks: HomeTask[];
  nextShift: { title: string; startAt: string; location: string | null } | null;
  kpis: HomeKpi[];
  feed: HomeFeedItem[];
  arrivals: HomeFeedItem[];
  housing: HomeHousing | null;
  gathering: HomeGathering | null;
  events: HomeEvent[];
};

type Grants = Awaited<ReturnType<AccessRightsService['effective']>>;

/**
 * Données de la page d'accueil. Chaque bloc n'est rempli que si la matrice de droits (rôles, types
 * d'équipe, exceptions) donne au compte le droit voulu : on ne compte jamais ce qu'il n'a pas le
 * droit de voir. Les tâches sont déduites des données (rien à saisir à la main).
 */
@Injectable()
export class HomeService {
  private readonly logger = new Logger(HomeService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly accessRights: AccessRightsService,
  ) {}

  /** Droit sur tout le périmètre du module (portée « tout ») au niveau demandé. */
  private can(grants: Grants, module: string, level: 'VIEW' | 'EDIT' = 'VIEW'): boolean {
    return (grants[module]?.pairs ?? []).some(
      (p) => p.scope === 'ALL' && LEVEL_RANK[p.level] >= LEVEL_RANK[level],
    );
  }

  private async count(sql: string, params: unknown[] = []): Promise<number> {
    try {
      const [row] = await this.dataSource.query(sql, params);
      return Number(row?.n ?? 0);
    } catch (error) {
      this.logger.warn(`Compteur d'accueil indisponible : ${(error as Error).message}`);
      return 0;
    }
  }

  async forUser(user: { id: number; email: string; roles: string[] }): Promise<HomeData> {
    const data: HomeData = {
      name: null,
      event: { openDate: HOME_CONFIG.eventOpenDate, daysLeft: daysUntil(HOME_CONFIG.eventOpenDate) },
      tasks: [],
      nextShift: null,
      kpis: [],
      feed: [],
      arrivals: [],
      housing: null,
      gathering: null,
      events: [],
    };

    // The reserved signup lane can open the real page, but never loads linked
    // volunteers, role grants or business data, even if populated later.
    if (isDurableAuthCanary() && isDurableSignupAddress(user.email)) return data;
    const grants = await this.accessRights.effective(user.id, user.roles);
    const [vol] = await this.dataSource.query(
      `SELECT id, "firstName" FROM volunteers WHERE user_id = $1 ORDER BY id LIMIT 1`,
      [user.id],
    );
    data.name = vol?.firstName ?? null;

    // Tâches déduites
    if (this.can(grants, 'ADMIN', 'EDIT')) {
      const requests = await this.count(`SELECT count(*) AS n FROM access_requests WHERE status = 'PENDING'`);
      if (requests > 0) data.tasks.push({ key: 'access-requests', label: requests === 1 ? "demande d'accès à traiter" : "demandes d'accès à traiter", count: requests, path: '/utilisateurs' });
      const apps = await this.count(`SELECT count(*) AS n FROM volunteer_applications WHERE status = 'PENDING'`);
      if (apps > 0) data.tasks.push({ key: 'applications', label: apps === 1 ? 'candidature bénévole à valider' : 'candidatures bénévoles à valider', count: apps, path: '/utilisateurs' });
    }

    // Mon prochain créneau (fiche bénévole liée)
    if (vol) {
      try {
        const [shift] = await this.dataSource.query(
          `SELECT m.title, s."startAt", s.location AS shift_location, m.location AS mission_location
             FROM volunteer_shift_assignments a
             JOIN volunteer_shifts s ON s.id = a.shift_id
             JOIN volunteer_missions m ON m.id = s.mission_id
            WHERE a.volunteer_id = $1 AND s."endAt" > now() AND a.status <> 'CANCELLED'
            ORDER BY s."startAt" LIMIT 1`,
          [vol.id],
        );
        if (shift) {
          data.nextShift = {
            title: shift.title,
            startAt: new Date(shift.startAt).toISOString(),
            location: shift.shift_location ?? shift.mission_location ?? null,
          };
        }
      } catch (error) {
        this.logger.warn(`Prochain créneau indisponible : ${(error as Error).message}`);
      }
    }

    await this.fillBlocks(data, grants);
    return data;
  }

  private async rows<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    try {
      const out = await this.dataSource.query(sql, params);
      return Array.isArray(out) ? (out as T[]) : [];
    } catch (error) {
      this.logger.warn(`Bloc d'accueil indisponible : ${(error as Error).message}`);
      return [];
    }
  }

  private iso(value: unknown): string {
    const d = new Date(String(value));
    return Number.isNaN(d.getTime()) ? new Date(0).toISOString() : d.toISOString();
  }

  /** Blocs chiffrés : chacun n'est rempli que si le compte a le droit de lecture « tout » du module. */
  private async fillBlocks(data: HomeData, grants: Grants): Promise<void> {
    const can = (module: string) => this.can(grants, module);

    // Chiffres clés
    if (can('PARTICIPANTS')) {
      const families = await this.count('SELECT count(*) AS n FROM registration_families');
      const week = await this.count(`SELECT count(*) AS n FROM registration_families WHERE "createdAt" > now() - interval '7 days'`);
      data.kpis.push({ key: 'families', label: 'Familles inscrites', value: families, hint: week ? `+${week} cette semaine` : undefined, path: '/inscriptions-familles' });
      const youth = await this.count(`SELECT count(*) AS n FROM participants WHERE type = 'JEUNE'`);
      data.kpis.push({ key: 'youth', label: 'Jeunes inscrits', value: youth, target: HOME_CONFIG.youthObjective, path: '/participants' });
    }
    if (can('VOLUNTEER_DIRECTORY')) {
      const n = await this.count('SELECT count(*) AS n FROM volunteers');
      data.kpis.push({ key: 'volunteers', label: 'Bénévoles', value: n, path: '/benevoles' });
    }

    // Hébergement : offre contre besoins, personnes placées par type (toutes délégations confondues)
    if (can('HOUSING')) {
      const offered = await this.rows<{ t: string; n: string }>(
        `SELECT accommodation_type AS t, COALESCE(sum("maxCapacity"), 0) AS n FROM host_families WHERE status = 'VALIDATED' GROUP BY 1`,
      );
      const need = await this.rows<{ t: string; n: string }>('SELECT type AS t, count(*) AS n FROM participants GROUP BY 1');
      const placedRows = await this.rows<{ t: string; n: string }>(
        `SELECT p.type AS t, count(DISTINCT a.participant_id) AS n
           FROM participant_host_family_assignments a JOIN participants p ON p.id = a.participant_id
          WHERE a.status <> 'CANCELLED' GROUP BY 1`,
      );
      const volunteers = await this.count('SELECT count(*) AS n FROM volunteers');
      const volunteersPlaced = await this.count('SELECT count(*) AS n FROM volunteer_team_lodgings');
      const pick = (rows: { t: string; n: string }[], t: string) => Number(rows.find((r) => r.t === t)?.n ?? 0);
      const family = pick(offered, 'FAMILY');
      const collective = pick(offered, 'COLLECTIVE');
      const youth = pick(need, 'JEUNE');
      const animators = pick(need, 'ANIMATEUR');
      data.housing = {
        offered: { total: family + collective, family, collective },
        needs: { total: youth + animators + volunteers, youth, animators, volunteers },
        placed: { youth: pick(placedRows, 'JEUNE'), animators: pick(placedRows, 'ANIMATEUR'), volunteers: volunteersPlaced },
      };
      const placedTotal = data.housing.placed.youth + data.housing.placed.animators + data.housing.placed.volunteers;
      data.kpis.push({ key: 'housed', label: 'Personnes hébergées', value: placedTotal, target: data.housing.needs.total, path: '/hebergement' });
    }

    // Remplissage des équipes et groupes de rassemblement
    if (can('GATHERING_GROUPS') || can('GATHERING_TEAMS')) {
      const [t] = await this.rows<{ total: string; complete: string; nogroup: string }>(
        `SELECT count(*) AS total,
                count(*) FILTER (WHERE members >= "maxSize") AS complete,
                count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM gathering_group_teams gt WHERE gt.team_id = x.id)) AS nogroup
           FROM (SELECT t.id, t."maxSize", count(tp.participant_id) AS members
                   FROM teams t LEFT JOIN team_participants tp ON tp.team_id = t.id GROUP BY t.id) x`,
      );
      const groups = await this.rows<{ id: number; name: string; category: string; cap: number; persons: string }>(
        `WITH sz AS (
           SELECT t.id, count(DISTINCT tp.participant_id) AS j,
                  ((CASE WHEN t.primary_animator_id IS NOT NULL THEN 1 ELSE 0 END)
                 + (CASE WHEN t.secondary_animator_id IS NOT NULL THEN 1 ELSE 0 END)) AS a
             FROM teams t LEFT JOIN team_participants tp ON tp.team_id = t.id GROUP BY t.id)
         SELECT g.id, g.name, g.category::text AS category, g.capacity_persons AS cap,
                COALESCE(sum(sz.j + CASE WHEN r.count_animators THEN sz.a ELSE 0 END), 0) AS persons
           FROM gathering_groups g
           JOIN gathering_repartitions r ON r.id = g.repartition_id
           LEFT JOIN gathering_group_teams gt ON gt.group_id = g.id
           LEFT JOIN sz ON sz.id = gt.team_id
          WHERE g.capacity_persons IS NOT NULL
          GROUP BY g.id, r.count_animators
         HAVING COALESCE(sum(sz.j + CASE WHEN r.count_animators THEN sz.a ELSE 0 END), 0) < g.capacity_persons
          ORDER BY random() LIMIT $1`,
        [HOME_CONFIG.gatheringGroupsShown],
      );
      data.gathering = {
        teamsTotal: Number(t?.total ?? 0),
        teamsComplete: Number(t?.complete ?? 0),
        teamsWithoutGroup: Number(t?.nogroup ?? 0),
        groups: groups.map((g) => ({ id: g.id, name: g.name, category: g.category, persons: Number(g.persons), capacity: Number(g.cap) })),
      };
      if (data.gathering.teamsWithoutGroup > 0 && can('GATHERING_TEAMS')) {
        data.tasks.push({ key: 'teams-without-group', label: data.gathering.teamsWithoutGroup === 1 ? 'équipe sans groupe de rassemblement' : 'équipes sans groupe de rassemblement', count: data.gathering.teamsWithoutGroup, path: '/rassemblement' });
      }
    }

    // Prochains événements
    if (can('AGENDA')) {
      const ev = await this.rows<{ id: number; title: string; eventDate: string; startTime: string; location: string | null }>(
        `SELECT id, title, to_char("eventDate", 'YYYY-MM-DD') AS "eventDate", "startTime", location
           FROM program_sequences WHERE "eventDate" >= current_date ORDER BY "eventDate", "startTime" LIMIT 4`,
      );
      data.events = ev.map((e) => ({ id: e.id, title: e.title, eventDate: String(e.eventDate), startTime: String(e.startTime), location: e.location ?? null }));
    }

    // Fil d'activité automatique (aucune saisie) : inscriptions, candidatures, événements créés, notes
    const feed: HomeFeedItem[] = [];
    if (can('PARTICIPANTS')) {
      for (const r of await this.rows<{ id: string; at: string }>(`SELECT id, "createdAt" AS at FROM registration_families ORDER BY "createdAt" DESC LIMIT 5`)) {
        const item = { key: `family-${r.id}`, kind: 'inscription', label: 'Nouvelle inscription de famille', at: this.iso(r.at), path: '/inscriptions-familles' };
        feed.push(item);
        data.arrivals.push(item);
      }
    }
    if (can('ADMIN')) {
      for (const r of await this.rows<{ id: number; at: string }>(`SELECT id, "createdAt" AS at FROM volunteer_applications ORDER BY "createdAt" DESC LIMIT 5`)) {
        const item = { key: `application-${r.id}`, kind: 'candidature', label: 'Nouvelle candidature bénévole', at: this.iso(r.at), path: '/utilisateurs' };
        feed.push(item);
        data.arrivals.push(item);
      }
    }
    if (can('AGENDA')) {
      for (const r of await this.rows<{ id: number; title: string; at: string }>(`SELECT id, title, "createdAt" AS at FROM program_sequences ORDER BY "createdAt" DESC LIMIT 4`)) {
        feed.push({ key: `event-${r.id}`, kind: 'événement', label: `Événement créé : ${r.title}`, at: this.iso(r.at), path: '/programme' });
      }
    }
    if (can('PERSON_NOTES')) {
      const n = await this.count(`SELECT count(*) AS n FROM person_notes WHERE "createdAt" > now() - interval '7 days'`);
      if (n > 0) feed.push({ key: 'notes', kind: 'note', label: n === 1 ? 'Une note ajoutée sur un participant cette semaine' : `${n} notes ajoutées sur des participants cette semaine`, at: new Date().toISOString(), path: '/participants' });
    }
    const byDate = (a: HomeFeedItem, b: HomeFeedItem) => b.at.localeCompare(a.at);
    data.feed = feed.sort(byDate).slice(0, 10);
    data.arrivals = data.arrivals.sort(byDate).slice(0, 5);
  }
}
