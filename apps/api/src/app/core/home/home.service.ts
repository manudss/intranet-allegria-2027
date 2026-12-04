import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AccessRightsService } from '../access-rights/access-rights.service';
import { LEVEL_RANK } from '../access-rights/access-modules';

export type HomeTask = { key: string; label: string; count: number; path: string };
export type HomeNews = { key: string; label: string; path: string };
export type HomeFigure = { key: string; label: string; value: number; path: string };
export type HomeData = {
  name: string | null;
  tasks: HomeTask[];
  nextShift: { title: string; startAt: string; location: string | null } | null;
  news: HomeNews[];
  figures: HomeFigure[];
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
    const grants = await this.accessRights.effective(user.id, user.roles);
    const data: HomeData = { name: null, tasks: [], nextShift: null, news: [], figures: [] };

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

    // Nouveautés (7 derniers jours)
    if (this.can(grants, 'PARTICIPANTS')) {
      const n = await this.count(`SELECT count(*) AS n FROM registration_families WHERE "createdAt" > now() - interval '7 days'`);
      if (n > 0) data.news.push({ key: 'families', label: n === 1 ? 'Une nouvelle famille inscrite cette semaine' : `${n} nouvelles familles inscrites cette semaine`, path: '/inscriptions-familles' });
    }
    if (this.can(grants, 'ADMIN')) {
      const n = await this.count(`SELECT count(*) AS n FROM volunteer_applications WHERE "createdAt" > now() - interval '7 days'`);
      if (n > 0) data.news.push({ key: 'new-applications', label: n === 1 ? 'Une nouvelle candidature bénévole cette semaine' : `${n} nouvelles candidatures bénévoles cette semaine`, path: '/utilisateurs' });
    }

    // Chiffres clés
    const figure = async (module: string, key: string, label: string, sql: string, path: string) => {
      if (!this.can(grants, module)) return;
      data.figures.push({ key, label, value: await this.count(sql), path });
    };
    await figure('PARTICIPANTS', 'participants', 'Participants', 'SELECT count(*) AS n FROM participants', '/participants');
    await figure('VOLUNTEER_DIRECTORY', 'volunteers', 'Bénévoles', 'SELECT count(*) AS n FROM volunteers', '/benevoles');
    await figure('GATHERING_GROUPS', 'groups', 'Délégations', 'SELECT count(*) AS n FROM groups', '/rassemblement');
    await figure('HOST_FAMILIES', 'host-families', "Familles d'accueil", 'SELECT count(*) AS n FROM host_families', '/familles');
    return data;
  }
}
