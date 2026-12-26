import { assertIdentityWritesEnabled, isDurableAuthCanary, isDurableSignupAddress } from './ovh-durable-auth';
import { managedVolunteerWritesEnabled, provisionManagedVolunteer } from './ovh-volunteer-broker';
import { randomBytes } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../entities';
import { CreateUserDto, UpdateUserDto } from './auth.types';
import { NeonAuth } from './neon-auth';

export interface UserSearchParams {
  q?: string;
  role?: string;
  teamType?: string;
  teamId?: number;
  groupId?: number;
  limit?: number;
  offset?: number;
}

export interface UserSearchItem {
  id: number;
  email: string;
  firstName: string | null;
  lastName: string | null;
  isActive: boolean;
  roles: string[];
  teams: string[];
  teamTypes: string[];
}

export interface UserSearchResult {
  items: UserSearchItem[];
  total: number;
  hasMore: boolean;
}

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
    private readonly neon: NeonAuth,
  ) {}

  async create(dto: CreateUserDto): Promise<User> {
    assertIdentityWritesEnabled();
    const email = dto.email.trim().toLowerCase();
    if (await this.usersRepository.findOneBy({ email })) {
      throw new ConflictException('Cet email possède déjà un compte Alegria.');
    }
    const isActive = dto.isActive ?? true;
    const neonAuthId = await this.withNeonAdmin(async (admin) => {
      const identity = await admin.create(email, dto.password);
      if (!isActive) await admin.setActive(identity.id, false);
      return identity.id;
    });
    return this.usersRepository.save(this.usersRepository.create({ email, neonAuthId, isActive }));
  }

  private async withNeonAdmin<T>(action: (admin: Awaited<ReturnType<NeonAuth['administrator']>>) => Promise<T>): Promise<T> {
    assertIdentityWritesEnabled();
    const admin = await this.neon.administrator();
    try { return await action(admin); }
    finally { await admin.close().catch(() => undefined); }
  }

  findAll(): Promise<User[]> {
    return this.usersRepository.find({ order: { createdAt: 'DESC' } });
  }

  /**
   * Recherche paginée pour les sélecteurs de personne. Aucun résultat sans texte (2 caractères
   * minimum) ni filtre : on ne renvoie jamais la liste complète. Les noms viennent de la fiche
   * bénévole liée au compte. Équipes et types : affectations en cours, équipes et types actifs
   * (même règle que les droits par type d'équipe).
   */
  /** Listes de filtres du sélecteur : actifs seulement, noms et codes (aucune donnée de personne). */
  async searchFilters(): Promise<{
    roles: { code: string; label: string }[];
    teamTypes: { code: string; label: string }[];
    teams: { id: number; name: string }[];
    groups: { id: number; name: string }[];
  }> {
    const q = <T>(sql: string): Promise<T[]> => this.usersRepository.query(sql);
    const [roles, teamTypes, teams, groups] = await Promise.all([
      q<{ code: string; label: string }>('SELECT code, label FROM roles ORDER BY label'),
      q<{ code: string; label: string }>(
        'SELECT code, label FROM volunteer_team_types WHERE "isActive" = true ORDER BY label',
      ),
      q<{ id: number; name: string }>(
        'SELECT id, name FROM volunteer_teams WHERE "isActive" = true ORDER BY name',
      ),
      q<{ id: number; name: string }>('SELECT id, name FROM groups ORDER BY name'),
    ]);
    return { roles, teamTypes, teams, groups };
  }

  async search(params: UserSearchParams): Promise<UserSearchResult> {
    const q = (params.q ?? '').trim();
    const hasFilter = Boolean(params.role || params.teamType || params.teamId || params.groupId);
    const limit = Math.min(Math.max(Math.trunc(params.limit ?? 10) || 10, 1), 20);
    const offset = Math.max(Math.trunc(params.offset ?? 0) || 0, 0);
    if (q.length < 2 && !hasFilter) return { items: [], total: 0, hasMore: false };

    const like = q.length >= 2 ? `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const current = `(m."startAt" IS NULL OR m."startAt" <= CURRENT_DATE)
          AND (m."endAt" IS NULL OR m."endAt" >= CURRENT_DATE)`;
    const rows: {
      id: number;
      email: string;
      isActive: boolean;
      firstName: string | null;
      lastName: string | null;
      total: string;
    }[] = await this.usersRepository.query(
      `SELECT u.id, u.email, u."isActive", v."firstName", v."lastName",
              COUNT(*) OVER () AS total
         FROM users u
         LEFT JOIN LATERAL (
           SELECT "firstName", "lastName" FROM volunteers WHERE user_id = u.id ORDER BY id LIMIT 1
         ) v ON true
        WHERE ($1::text IS NULL OR u.email ILIKE $1 ESCAPE '\\'
               OR EXISTS (SELECT 1 FROM volunteers x WHERE x.user_id = u.id AND (
                    x."firstName" ILIKE $1 ESCAPE '\\' OR x."lastName" ILIKE $1 ESCAPE '\\'
                    OR (x."firstName" || ' ' || x."lastName") ILIKE $1 ESCAPE '\\'
                    OR (x."lastName" || ' ' || x."firstName") ILIKE $1 ESCAPE '\\')))
          AND ($2::text IS NULL OR EXISTS (
                SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
                 WHERE ur.user_id = u.id AND r.code = $2))
          AND ($3::text IS NULL OR EXISTS (
                SELECT 1 FROM volunteers x
                  JOIN volunteer_team_memberships m ON m.volunteer_id = x.id
                  JOIN volunteer_teams vt ON vt.id = m.volunteer_team_id AND vt."isActive" = true
                  JOIN volunteer_team_types tt ON tt.id = vt.type_id AND tt."isActive" = true
                 WHERE x.user_id = u.id AND tt.code = $3 AND ${current}))
          AND ($4::int IS NULL OR EXISTS (
                SELECT 1 FROM volunteers x
                  JOIN volunteer_team_memberships m ON m.volunteer_id = x.id
                  JOIN volunteer_teams vt ON vt.id = m.volunteer_team_id AND vt."isActive" = true
                 WHERE x.user_id = u.id AND vt.id = $4 AND ${current}))
          AND ($5::int IS NULL OR EXISTS (
                SELECT 1 FROM user_group_scopes g WHERE g.user_id = u.id AND g.group_id = $5))
        ORDER BY lower(u.email), u.id
        LIMIT $6 OFFSET $7`,
      [
        like,
        params.role ?? null,
        params.teamType ?? null,
        params.teamId ?? null,
        params.groupId ?? null,
        limit,
        offset,
      ],
    );
    const total = rows.length > 0 ? Number(rows[0].total) : 0;
    if (rows.length === 0) return { items: [], total, hasMore: false };

    const ids = rows.map((r) => Number(r.id));
    const roleRows: { user_id: number; code: string }[] = await this.usersRepository.query(
      `SELECT ur.user_id, r.code FROM user_roles ur JOIN roles r ON r.id = ur.role_id
        WHERE ur.user_id = ANY($1::int[]) ORDER BY r.code`,
      [ids],
    );
    const teamRows: { user_id: number; name: string; type_label: string | null }[] =
      await this.usersRepository.query(
        `SELECT DISTINCT x.user_id, vt.name, tt.label AS type_label
           FROM volunteers x
           JOIN volunteer_team_memberships m ON m.volunteer_id = x.id
           JOIN volunteer_teams vt ON vt.id = m.volunteer_team_id AND vt."isActive" = true
           LEFT JOIN volunteer_team_types tt ON tt.id = vt.type_id AND tt."isActive" = true
          WHERE x.user_id = ANY($1::int[]) AND ${current}
          ORDER BY vt.name`,
        [ids],
      );
    const items: UserSearchItem[] = rows.map((r) => {
      const id = Number(r.id);
      const mine = teamRows.filter((t) => Number(t.user_id) === id);
      return {
        id,
        email: r.email,
        firstName: r.firstName ?? null,
        lastName: r.lastName ?? null,
        isActive: r.isActive,
        roles: roleRows.filter((x) => Number(x.user_id) === id).map((x) => x.code),
        teams: [...new Set(mine.map((t) => t.name))],
        teamTypes: [
          ...new Set(mine.map((t) => t.type_label).filter((l): l is string => Boolean(l))),
        ],
      };
    });
    return { items, total, hasMore: offset + items.length < total };
  }

  /**
   * Page Utilisateurs (ADMIN) : liste de personnes = fiches bénévoles (avec ou sans compte) et
   * comptes sans fiche. Recherche par nom ou email ; 50 résultats au plus, tri par nom.
   */
  async listPeople(q: string | undefined) {
    const text = (q ?? '').trim();
    const like = text ? `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    type Row = {
      volunteerId: number | null; firstName: string | null; lastName: string | null;
      volunteerEmail: string | null; userId: number | null; email: string | null; isActive: boolean | null;
    };
    const vols: Row[] = await this.usersRepository.query(
      `SELECT v.id AS "volunteerId", v."firstName", v."lastName", v.email AS "volunteerEmail",
              u.id AS "userId", u.email, u."isActive"
         FROM volunteers v LEFT JOIN users u ON u.id = v.user_id
        WHERE $1::text IS NULL OR (v."firstName" || ' ' || v."lastName") ILIKE $1 ESCAPE '\\'
              OR (v."lastName" || ' ' || v."firstName") ILIKE $1 ESCAPE '\\'
              OR v.email ILIKE $1 ESCAPE '\\' OR u.email ILIKE $1 ESCAPE '\\'
        ORDER BY lower(v."lastName"), lower(v."firstName") LIMIT 50`,
      [like],
    );
    const orphans: Row[] = await this.usersRepository.query(
      `SELECT NULL::int AS "volunteerId", NULL AS "firstName", NULL AS "lastName", NULL AS "volunteerEmail",
              u.id AS "userId", u.email, u."isActive"
         FROM users u
        WHERE NOT EXISTS (SELECT 1 FROM volunteers x WHERE x.user_id = u.id)
          AND ($1::text IS NULL OR u.email ILIKE $1 ESCAPE '\\')
        ORDER BY lower(u.email) LIMIT 50`,
      [like],
    );
    const rows = [...vols, ...orphans].slice(0, 50);
    const ids = rows.map((r) => r.userId).filter((x): x is number => x !== null).map(Number);
    const roleRows: { user_id: number; code: string }[] = ids.length
      ? await this.usersRepository.query(
          `SELECT ur.user_id, r.code FROM user_roles ur JOIN roles r ON r.id = ur.role_id
            WHERE ur.user_id = ANY($1::int[]) ORDER BY r.code`,
          [ids],
        )
      : [];
    return rows.map((r) => ({
      volunteerId: r.volunteerId === null ? null : Number(r.volunteerId),
      userId: r.userId === null ? null : Number(r.userId),
      name: [r.firstName, r.lastName].filter(Boolean).join(' ') || null,
      email: r.email ?? r.volunteerEmail,
      hasAccount: r.userId !== null,
      isActive: r.isActive,
      roles: r.userId === null ? [] : roleRows.filter((x) => Number(x.user_id) === Number(r.userId)).map((x) => x.code),
    }));
  }

  private provisionalPassword(): string {
    return randomBytes(9).toString('base64url');
  }

  /** Crée (ou retrouve par email) le compte d'une fiche, lui donne le rôle ANIMATOR et le lie. */
  private async createAccountForVolunteer(
    manager: import('typeorm').EntityManager,
    volunteerId: number,
    email: string,
  ): Promise<{ userId: number; provisionalPassword: string | null }> {
    assertIdentityWritesEnabled();
    const mail = email.toLowerCase().trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) throw new BadRequestException("L'adresse email est invalide");
    let provisional: string | null = null;
    const [existing] = await manager.query(`SELECT id, neon_auth_id FROM users WHERE email = $1 FOR UPDATE`, [mail]);
    let userId: number;
    if (existing) {
      if (!existing.neon_auth_id) throw new ConflictException('Ce compte Alegria doit être rattaché à Better Auth.');
      userId = Number(existing.id);
      const [taken] = await manager.query(`SELECT id FROM volunteers WHERE user_id = $1 AND id <> $2`, [userId, volunteerId]);
      if (taken) throw new ConflictException('Cet email a déjà un compte lié à une autre fiche.');
    } else {
      provisional = this.provisionalPassword();
      const password = provisional;
      const identity = await this.withNeonAdmin((admin) => admin.create(mail, password));
      const [row] = await manager.query(
        `INSERT INTO users (email, neon_auth_id, "isActive") VALUES ($1, $2, true) RETURNING id`,
        [mail, identity.id],
      );
      userId = Number(row.id);
    }
    await manager.query(`UPDATE volunteers SET user_id = $1 WHERE id = $2`, [userId, volunteerId]);
    await manager.query(
      `INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE code = 'ANIMATOR' ON CONFLICT DO NOTHING`,
      [userId],
    );
    return { userId, provisionalPassword: provisional };
  }

  /** Crée le compte d'une fiche existante (rôle ANIMATOR par défaut, comme les bénévoles validés). */
  async createAccountFor(volunteerId: number, email?: string) {
    assertIdentityWritesEnabled();
    return this.usersRepository.manager.transaction(async (manager) => {
      const [vol] = await manager.query(`SELECT id, email, user_id FROM volunteers WHERE id = $1 FOR UPDATE`, [volunteerId]);
      if (!vol) throw new NotFoundException(`Fiche bénévole ${volunteerId} introuvable`);
      if (vol.user_id !== null) throw new ConflictException('Cette fiche a déjà un compte.');
      const mail = email ?? vol.email;
      if (!mail) throw new BadRequestException("Un email est nécessaire pour créer le compte.");
      return this.createAccountForVolunteer(manager, volunteerId, mail);
    });
  }

  /** Ajoute un nouveau bénévole (fiche), avec compte si un email est donné. */
  async addVolunteer(input: { firstName?: string; lastName?: string; email?: string; phone?: string; createAccount?: boolean }, actorId?: number) {
    const firstName = String(input.firstName ?? '').trim().slice(0, 120);
    const lastName = String(input.lastName ?? '').trim().slice(0, 120);
    if (!firstName || !lastName) throw new BadRequestException('Prénom et nom obligatoires.');
    const email = String(input.email ?? '').trim() || null;
    const phone = String(input.phone ?? '').trim().slice(0, 40) || null;
    if (input.createAccount !== undefined && typeof input.createAccount !== 'boolean') throw new BadRequestException('Choix de création de compte non valide.');
    if (input.createAccount && !email) throw new BadRequestException('Un e-mail est nécessaire pour créer le compte.');
    if (isDurableAuthCanary()) {
      if (!managedVolunteerWritesEnabled()) throw new ServiceUnavailableException('L’ajout de bénévoles n’est pas activé sur cette préprod.');
      if (!actorId || !Number.isSafeInteger(actorId)) throw new ForbiddenException('Compte administrateur requis.');
      const address = email?.toLowerCase() ?? null;
      if (input.createAccount && (!address || !isDurableSignupAddress(address))) {
        throw new BadRequestException('Le compte doit utiliser une adresse valide en @test.alegria2027.fr.');
      }
      const [actor] = await this.usersRepository.query(`SELECT public.ovh_can_add_managed_volunteer($1,NULL) AS ok`, [actorId]);
      if (actor?.ok !== true) throw new ForbiddenException('Compte administrateur de recette requis.');
      if (input.createAccount && address) {
        const [check] = await this.usersRepository.query(`SELECT public.ovh_can_add_managed_volunteer($1,$2) AS ok`, [actorId,address]);
        if (check?.ok !== true) throw new ConflictException('Cette adresse est déjà liée à un compte ou à une fiche bénévole.');
        const provisionalPassword = randomBytes(24).toString('base64url');
        const created = await provisionManagedVolunteer({actorId,firstName,lastName,email:address,phone,password:provisionalPassword});
        return {...created,provisionalPassword};
      }
      try {
        const result = await this.usersRepository.query(`SELECT * FROM public.ovh_add_managed_volunteer($1,$2,$3,$4,$5,NULL)`,
          [actorId,firstName,lastName,address,phone]) as {volunteer_id:number;user_id:number|null}[];
        if (result.length !== 1 || !Number.isSafeInteger(result[0].volunteer_id) || result[0].user_id!==null)
          throw new Error('No exact confirmed volunteer.');
        return {volunteerId:result[0].volunteer_id,userId:null,provisionalPassword:null};
      } catch { throw new ServiceUnavailableException('La fiche bénévole n’a pas été enregistrée.'); }

    }
    if (input.createAccount) assertIdentityWritesEnabled();
    return this.usersRepository.manager.transaction(async (manager) => {
      const [row] = await manager.query(
        `INSERT INTO volunteers ("firstName", "lastName", email, phone) VALUES ($1, $2, $3, $4) RETURNING id`,
        [firstName, lastName, email, phone],
      );
      const volunteerId = Number(row.id);
      if (input.createAccount && email) {
        const acc = await this.createAccountForVolunteer(manager, volunteerId, email);
        return { volunteerId, ...acc };
      }
      return { volunteerId, userId: null, provisionalPassword: null };
    });
  }

  /** Candidatures bénévoles du site public, à valider. */
  listApplications() {
    return this.usersRepository.query(
      `SELECT id, "firstName", "lastName", email, phone, "missionsOfInterest", availability, motivation, status, "createdAt"
         FROM volunteer_applications WHERE status = 'PENDING' ORDER BY id LIMIT 200`,
    );
  }

  /** Valide une candidature : fiche bénévole + compte + rôle ANIMATOR. Aucun email envoyé. */
  async approveApplication(id: number) {
    assertIdentityWritesEnabled();
    return this.usersRepository.manager.transaction(async (manager) => {
      const [app] = await manager.query(`SELECT * FROM volunteer_applications WHERE id = $1 FOR UPDATE`, [id]);
      if (!app) throw new NotFoundException('Candidature introuvable.');
      if (app.status !== 'PENDING') throw new BadRequestException('Candidature déjà traitée.');
      const [row] = await manager.query(
        `INSERT INTO volunteers ("firstName", "lastName", email, phone) VALUES ($1, $2, $3, $4) RETURNING id`,
        [app.firstName, app.lastName, app.email, app.phone],
      );
      const acc = await this.createAccountForVolunteer(manager, Number(row.id), app.email);
      await manager.query(`UPDATE volunteer_applications SET status = 'APPROVED' WHERE id = $1`, [id]);
      return { volunteerId: Number(row.id), ...acc };
    });
  }

  async rejectApplication(id: number) {
    const res = await this.usersRepository.query(
      `UPDATE volunteer_applications SET status = 'REJECTED' WHERE id = $1 AND status = 'PENDING' RETURNING id`,
      [id],
    );
    if (!res.length) throw new BadRequestException('Candidature introuvable ou déjà traitée.');
    return { ok: true };
  }

  /** Fiches bénévoles proposables pour un lien (sans compte lié), recherche par nom. */
  searchLinkableVolunteers(q: string) {
    const text = (q ?? '').trim();
    if (text.length < 2) return Promise.resolve([]);
    const like = `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    return this.usersRepository.query(
      `SELECT id, "firstName", "lastName" FROM volunteers
        WHERE user_id IS NULL AND (("firstName" || ' ' || "lastName") ILIKE $1 ESCAPE '\\'
              OR ("lastName" || ' ' || "firstName") ILIKE $1 ESCAPE '\\')
        ORDER BY "lastName", "firstName" LIMIT 20`,
      [like],
    );
  }

  /** Lie (ou délie avec null) le compte à une fiche bénévole. Une fiche ne sert qu'à un compte. */
  async linkVolunteer(userId: number, volunteerId: number | null) {
    assertIdentityWritesEnabled();
    await this.findOne(userId);
    await this.usersRepository.query(`UPDATE volunteers SET user_id = NULL WHERE user_id = $1`, [userId]);
    if (volunteerId === null) return { ok: true };
    const [vol] = await this.usersRepository.query(`SELECT id, user_id FROM volunteers WHERE id = $1`, [volunteerId]);
    if (!vol) throw new NotFoundException(`Fiche bénévole ${volunteerId} introuvable`);
    if (vol.user_id !== null && Number(vol.user_id) !== userId)
      throw new ConflictException('Cette fiche est déjà liée à un autre compte.');
    await this.usersRepository.query(`UPDATE volunteers SET user_id = $1 WHERE id = $2`, [userId, volunteerId]);
    return { ok: true };
  }

  async findOne(id: number): Promise<User> {
    const user = await this.usersRepository.findOneBy({ id });

    if (!user) {
      throw new NotFoundException(`Utilisateur ${id} introuvable`);
    }

    return user;
  }

  async update(id: number, dto: UpdateUserDto): Promise<User> {
    assertIdentityWritesEnabled();
    const user = await this.findOne(id);

    const changeActive = typeof dto.isActive === 'boolean';
    if (dto.password || changeActive) {
      const id = user.neonAuthId;
      if (!id) throw new ConflictException('Ce compte Alegria doit être rattaché à Better Auth.');
      if (dto.isActive === false && changeActive) {
        // Cut off business access immediately, even if Neon is temporarily unavailable.
        await this.usersRepository.update({ id: user.id }, { isActive: false });
      }
      await this.withNeonAdmin(async (admin) => {
        if (dto.password) await admin.changePassword(id, dto.password);
        if (changeActive) await admin.setActive(id, dto.isActive === true);
      });
      if (changeActive) user.isActive = dto.isActive === true;
    }

    return this.usersRepository.save(user);
  }
}
