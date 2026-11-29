import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Optional } from '@nestjs/common';
import { PlacesService } from '../places/places.service';

import { DataSource, EntityManager, In, Repository } from 'typeorm';
import {
  GatheringGroup,
  GatheringGroupCategory,
  GatheringGroupManager,
  GatheringGroupSequence,
  GatheringGroupTeam,
  GatheringGroupVolunteerTeam,
  GatheringRepartition,
  ProgramSequence,
  ProgramSequenceTrack,
  Team,
  VolunteerTeam,
} from '../entities';
import type { GatheringScopeInfo } from '../auth/access-module.decorator';
import {
  ApplyAssignmentsDto,
  CreateGroupDto,
  CreateRepartitionDto,
  SetManagersDto,
  UpdateGroupDto,
  UpdateRepartitionDto,
} from './gathering-groups.types';

/** Seuil d'alerte « groupe presque complet » (90 % de la capacité). */
const ALMOST_FULL_RATIO = 0.9;

export type GatheringAlert =
  | { kind: 'OVERFLOW'; groupId: number; message: string }
  | { kind: 'FULL'; groupId: number; message: string }
  | { kind: 'ALMOST_FULL'; groupId: number; message: string }
  | { kind: 'TEAM_WITHOUT_TRACK'; groupId: number; teamId: number; teamName: string; message: string }
  | {
      kind: 'SEQUENCE_OVERLAP';
      groupId: number;
      teamId: number;
      teamName: string;
      repartitionId: number;
      otherRepartitionId: number;
      otherGroupName: string;
      sequenceTitle: string;
      otherSequenceTitle: string;
      message: string;
    };

/** Appartenance d'une équipe à un groupe d'une autre répartition. */
export type OtherMembership = {
  groupId: number;
  groupName: string;
  category: GatheringGroupCategory;
  repartitionId: number;
  repartitionName: string;
};

type GroupGauge = {
  groupId: number;
  jeunes: number;
  animateurs: number;
  persons: number;
  teamCount: number;
  capacity: number | null;
  overflow: boolean;
  almostFull: boolean;
};

@Injectable()
export class GatheringGroupsService {
  constructor(
    @InjectRepository(GatheringRepartition)
    private readonly repartitions: Repository<GatheringRepartition>,
    @InjectRepository(GatheringGroup)
    private readonly groups: Repository<GatheringGroup>,
    @InjectRepository(GatheringGroupSequence)
    private readonly sequenceLinks: Repository<GatheringGroupSequence>,
    @InjectRepository(GatheringGroupTeam)
    private readonly teamLinks: Repository<GatheringGroupTeam>,
    @InjectRepository(GatheringGroupVolunteerTeam)
    private readonly volunteerTeamLinks: Repository<GatheringGroupVolunteerTeam>,
    @InjectRepository(GatheringGroupManager)
    private readonly managerLinks: Repository<GatheringGroupManager>,
    @InjectRepository(Team)
    private readonly teams: Repository<Team>,
    @InjectRepository(ProgramSequence)
    private readonly sequences: Repository<ProgramSequence>,
    @InjectRepository(VolunteerTeam)
    private readonly volunteerTeams: Repository<VolunteerTeam>,
    private readonly dataSource: DataSource,
    @Optional() private readonly places?: PlacesService,
  ) {}

  /** Lieu/salle du référentiel : valide la salle côté serveur et aligne le texte historique. */
  private async applyPlace(target: { placeId: number | null; roomId: number | null; location: string | null }, dto: { placeId?: number | null; roomId?: number | null; location?: string | null; confirmReplaceLocation?: boolean }, creating: boolean) {
    const has = (k: string) => Object.prototype.hasOwnProperty.call(dto, k);
    if (has('placeId') || has('roomId')) {
      if (!this.places) throw new BadRequestException('Référentiel des lieux indisponible');
      const placeId = has('placeId') ? dto.placeId ?? null : target.placeId;
      // Salle : explicite si fournie ; sinon conservée tant que le lieu ne change pas.
      const roomId = has('roomId') ? dto.roomId ?? null : has('placeId') && placeId !== target.placeId ? null : target.roomId;
      const r = await this.places.resolveLocation(placeId, roomId);
      if (!creating && r.text !== null && target.location && target.location !== r.text && dto.confirmReplaceLocation !== true) {
        // Jamais de remplacement silencieux d'un texte de lieu existant : l'ancien texte est nommé, l'appelant confirme.
        throw new ConflictException({
          statusCode: 409,
          code: 'LOCATION_REPLACE',
          message: `Le texte de lieu « ${target.location} » sera remplacé par « ${r.text} ». Confirmez pour continuer.`,
          from: target.location,
          to: r.text,
        });
      }
      target.placeId = r.placeId;
      target.roomId = r.roomId;
      if (r.text !== null) target.location = r.text;
      else if (has('location')) target.location = dto.location ?? null;
    } else if (!creating && has('location') && (target.placeId !== null || target.roomId !== null)) {
      // Texte libre modifié à la main : le lieu du référentiel n'est plus celui affiché.
      target.placeId = null;
      target.roomId = null;
    }
  }

  // ---- Portée « ses groupes » -----------------------------------------

  private assertRepartitionWritable(scope: GatheringScopeInfo) {
    // Créer, régler ou supprimer une répartition n'est pas une action sur « ses groupes » :
    // il faut la portée « tout » (la nomination des responsables vient après).
    if (!scope.all) {
      throw new ForbiddenException('Portée insuffisante : répartition hors de vos groupes');
    }
  }

  private assertGroupInScope(scope: GatheringScopeInfo, groupId: number) {
    if (!scope.all && !scope.gatheringGroupIds.includes(groupId)) {
      throw new NotFoundException(`Groupe de rassemblement ${groupId} introuvable`);
    }
  }

  private scopeFilter(scope: GatheringScopeInfo): number[] | null {
    return scope.all ? null : scope.gatheringGroupIds;
  }

  // ---- Comptages --------------------------------------------------------

  /** Personnes d'une équipe : jeunes + animateurs (1 ou 2) si le comptage les inclut. */
  private teamPersons(
    team: { jeunes: number; animateurs: number },
    countAnimators: boolean,
  ): number {
    return team.jeunes + (countAnimators ? team.animateurs : 0);
  }

  private async teamSizes(
    teamIds: number[],
    manager?: EntityManager,
  ): Promise<Map<number, { jeunes: number; animateurs: number }>> {
    const out = new Map<number, { jeunes: number; animateurs: number }>();
    if (!teamIds.length) return out;
    const rows: { id: number; jeunes: string; animateurs: string }[] = await (manager ?? this.dataSource).query(
      `SELECT t.id,
              COUNT(DISTINCT tp.participant_id) AS jeunes,
              ((CASE WHEN t.primary_animator_id IS NOT NULL THEN 1 ELSE 0 END)
             + (CASE WHEN t.secondary_animator_id IS NOT NULL THEN 1 ELSE 0 END)) AS animateurs
         FROM teams t
         LEFT JOIN team_participants tp ON tp.team_id = t.id
        WHERE t.id = ANY($1::int[])
        GROUP BY t.id`,
      [teamIds],
    );
    for (const row of rows) {
      out.set(row.id, { jeunes: Number(row.jeunes), animateurs: Number(row.animateurs) });
    }
    return out;
  }

  private gauge(
    group: GatheringGroup,
    counts: { jeunes: number; animateurs: number },
    teamCount: number,
    countAnimators: boolean,
  ): GroupGauge {
    const persons = this.teamPersons(counts, countAnimators);
    const capacity = group.capacityPersons;
    const overflow = capacity != null && persons > capacity;
    return {
      groupId: group.id,
      jeunes: counts.jeunes,
      animateurs: counts.animateurs,
      persons,
      teamCount,
      capacity,
      overflow,
      almostFull: capacity != null && !overflow && persons >= ALMOST_FULL_RATIO * capacity,
    };
  }

  private async groupCounts(groupIds: number[]): Promise<{
    byGroup: Map<number, { jeunes: number; animateurs: number; teamCount: number }>;
    teamIds: Map<number, number[]>;
  }> {
    const byGroup = new Map<number, { jeunes: number; animateurs: number; teamCount: number }>();
    const teamIds = new Map<number, number[]>();
    if (!groupIds.length) return { byGroup, teamIds };
    const links = await this.teamLinks.find({ where: { groupId: In(groupIds) } });
    const allTeamIds = [...new Set(links.map((l) => l.teamId))];
    const sizes = await this.teamSizes(allTeamIds);
    for (const groupId of groupIds) {
      const own = links.filter((l) => l.groupId === groupId);
      let jeunes = 0;
      let animateurs = 0;
      for (const link of own) {
        const size = sizes.get(link.teamId) ?? { jeunes: 0, animateurs: 0 };
        jeunes += size.jeunes;
        animateurs += size.animateurs;
      }
      byGroup.set(groupId, { jeunes, animateurs, teamCount: own.length });
      teamIds.set(
        groupId,
        own.map((l) => l.teamId),
      );
    }
    return { byGroup, teamIds };
  }

  /** Créneaux liés à chaque groupe (relation plusieurs-à-plusieurs), triés par date et heure. */
  private async groupSequences(groupIds: number[]) {
    const out = new Map<
      number,
      {
        id: number;
        title: string;
        eventDate: string;
        startTime: string;
        endTime: string;
        track: string;
        location: string | null;
      }[]
    >();
    if (!groupIds.length) return out;
    const rows: {
      group_id: number;
      id: number;
      title: string;
      eventDate: string;
      startTime: string;
      endTime: string;
      track: string;
      location: string | null;
    }[] = await this.dataSource.query(
      `SELECT gs.group_id, s.id, s.title, s."eventDate"::text AS "eventDate", s."startTime"::text AS "startTime",
              s."endTime"::text AS "endTime", s.track::text AS track, s.location
         FROM gathering_group_sequences gs
         JOIN program_sequences s ON s.id = gs.program_sequence_id
        WHERE gs.group_id = ANY($1::int[])
        ORDER BY s."eventDate", s."startTime", s.id`,
      [groupIds],
    );
    for (const { group_id, ...seq } of rows) {
      out.set(group_id, [...(out.get(group_id) ?? []), seq]);
    }
    return out;
  }

  // ---- Lecture : page centrale ------------------------------------------

  /**
   * Répartitions visibles : celles liées à un événement du jour demandé, plus les autonomes.
   * Portée « ses groupes » : seuls les groupes gérés sont renvoyés.
   */
  async list(date: string | undefined, scope: GatheringScopeInfo) {
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new BadRequestException('date attendue au format YYYY-MM-DD');
    }
    const qb = this.repartitions
      .createQueryBuilder('r')
      .leftJoinAndMapOne('r.programSequence', ProgramSequence, 's', 's.id = r.program_sequence_id')
      .orderBy('r.id', 'ASC');
    if (date) {
      qb.where(
        `r.program_sequence_id IS NULL OR s."eventDate" = :date OR EXISTS (
           SELECT 1 FROM gathering_group_sequences gs
             JOIN gathering_groups g ON g.id = gs.group_id
             JOIN program_sequences s2 ON s2.id = gs.program_sequence_id
            WHERE g.repartition_id = r.id AND s2."eventDate" = :date)`,
        { date },
      );
    }
    const repartitions = await qb.getMany();

    const allGroups = repartitions.length
      ? await this.groups.find({
          where: { repartitionId: In(repartitions.map((r) => r.id)) },
          order: { id: 'ASC' },
        })
      : [];
    const filter = this.scopeFilter(scope);
    const groups = filter ? allGroups.filter((g) => filter.includes(g.id)) : allGroups;
    const { byGroup, teamIds } = await this.groupCounts(groups.map((g) => g.id));
    const sequencesByGroup = await this.groupSequences(groups.map((g) => g.id));

    return repartitions.map((r) => {
      const own = groups.filter((g) => g.repartitionId === r.id);
      return {
        id: r.id,
        name: r.name,
        notes: r.notes,
        allowOverflow: r.allowOverflow,
        countAnimators: r.countAnimators,
        programSequenceId: r.programSequenceId,
        sequence: r.programSequence
          ? {
              id: r.programSequence.id,
              title: r.programSequence.title,
              eventDate: r.programSequence.eventDate,
              startTime: r.programSequence.startTime,
              endTime: r.programSequence.endTime,
              track: r.programSequence.track,
              location: r.programSequence.location,
            }
          : null,
        groups: own.map((g) => {
          const counts = byGroup.get(g.id) ?? { jeunes: 0, animateurs: 0, teamCount: 0 };
          const gauge = this.gauge(g, counts, counts.teamCount, r.countAnimators);
          return {
            id: g.id,
            name: g.name,
            category: g.category,
            location: g.location,
            ...gauge,
            teamIds: teamIds.get(g.id) ?? [],
            sequences: sequencesByGroup.get(g.id) ?? [],
          };
        }),
      };
    });
  }

  // ---- Écriture : répartitions ------------------------------------------

  async createRepartition(dto: CreateRepartitionDto, scope: GatheringScopeInfo) {
    this.assertRepartitionWritable(scope);
    if (!dto.name?.trim()) throw new BadRequestException('Le nom est obligatoire.');
    let sequence: ProgramSequence | null = null;
    if (dto.programSequenceId != null) {
      sequence = await this.sequences.findOneBy({ id: dto.programSequenceId });
      if (!sequence) throw new BadRequestException('Événement de l\'agenda introuvable.');
    }
    const repartition = this.repartitions.create({
      name: dto.name.trim(),
      programSequenceId: sequence?.id ?? null,
      notes: dto.notes ?? null,
    });
    return this.repartitions.save(repartition);
  }

  async updateRepartition(id: number, dto: UpdateRepartitionDto, scope: GatheringScopeInfo) {
    this.assertRepartitionWritable(scope);
    const repartition = await this.findRepartition(id);
    const previousSequenceId = repartition.programSequenceId;
    if (dto.name !== undefined) {
      if (!dto.name?.trim()) throw new BadRequestException('Le nom est obligatoire.');
      repartition.name = dto.name.trim();
    }
    if (Object.prototype.hasOwnProperty.call(dto, 'programSequenceId')) {
      if (dto.programSequenceId == null) {
        repartition.programSequenceId = null;
      } else {
        const sequence = await this.sequences.findOneBy({ id: dto.programSequenceId });
        if (!sequence) throw new BadRequestException('Événement de l\'agenda introuvable.');
        repartition.programSequenceId = sequence.id;
      }
    }
    if (Object.prototype.hasOwnProperty.call(dto, 'notes')) {
      repartition.notes = dto.notes ?? null;
    }
    if (dto.countAnimators !== undefined) repartition.countAnimators = dto.countAnimators;
    const saved = await this.repartitions.save(repartition);
    if (saved.programSequenceId != null && saved.programSequenceId !== previousSequenceId) {
      // Seulement quand l'événement de la répartition CHANGE (jamais sur un simple renvoi de la même
      // valeur) : un lien retiré groupe par groupe ne réapparaît pas.
      await this.dataSource.query(
        `INSERT INTO gathering_group_sequences (group_id, program_sequence_id)
         SELECT id, $2 FROM gathering_groups WHERE repartition_id = $1 ON CONFLICT DO NOTHING`,
        [saved.id, saved.programSequenceId],
      );
    }
    return saved;
  }

  /** Dérogation au dépassement bloquant : réservée au niveau Gérer (garde), toujours explicite. */
  async setOverflow(id: number, allowOverflow: boolean, scope: GatheringScopeInfo) {
    this.assertRepartitionWritable(scope);
    const repartition = await this.findRepartition(id);
    repartition.allowOverflow = allowOverflow === true;
    return this.repartitions.save(repartition);
  }

  async removeRepartition(id: number, scope: GatheringScopeInfo) {
    this.assertRepartitionWritable(scope);
    const repartition = await this.findRepartition(id);
    await this.repartitions.remove(repartition);
  }

  /**
   * Duplique la structure d'une répartition (groupes, catégories, capacités, lieux, liens)
   * sans les affectations d'équipes ni les responsables : la nouvelle répartition part vide.
   */
  async duplicateRepartition(id: number, name: string | undefined, scope: GatheringScopeInfo) {
    this.assertRepartitionWritable(scope);
    const source = await this.findRepartition(id);
    const sourceGroups = await this.groups.find({
      where: { repartitionId: id },
      order: { id: 'ASC' },
    });
    return this.dataSource.transaction(async (manager) => {
      const copy = await manager.save(
        manager.create(GatheringRepartition, {
          name: (name?.trim() || `${source.name} (copie)`).slice(0, 150),
          programSequenceId: source.programSequenceId,
          allowOverflow: source.allowOverflow,
          countAnimators: source.countAnimators,
          notes: source.notes,
        }),
      );
      for (const group of sourceGroups) {
        const copiedGroup = await manager.save(
          manager.create(GatheringGroup, {
            repartitionId: copy.id,
            name: group.name,
            category: group.category,
            capacityPersons: group.capacityPersons,
            location: group.location,
            placeId: group.placeId,
            roomId: group.roomId,
            hostingGroupId: group.hostingGroupId,
            documentLinkId: group.documentLinkId,
            notes: group.notes,
          }),
        );
        await manager.query(
          `INSERT INTO gathering_group_sequences (group_id, program_sequence_id)
           SELECT $2, program_sequence_id FROM gathering_group_sequences WHERE group_id = $1`,
          [group.id, copiedGroup.id],
        );
      }
      return copy;
    });
  }

  // ---- Écriture : groupes -------------------------------------------------

  async createGroup(repartitionId: number, dto: CreateGroupDto, scope: GatheringScopeInfo) {
    this.assertRepartitionWritable(scope);
    const parent = await this.findRepartition(repartitionId);
    if (!dto.name?.trim()) throw new BadRequestException('Le nom est obligatoire.');
    this.assertCapacity(dto.capacityPersons);
    const group = this.groups.create({
      repartitionId,
      name: dto.name.trim(),
      category: dto.category ?? GatheringGroupCategory.MIXTE,
      capacityPersons: dto.capacityPersons ?? null,
      location: dto.location ?? null,
      hostingGroupId: dto.hostingGroupId ?? null,
      documentLinkId: dto.documentLinkId ?? null,
      notes: dto.notes ?? null,
    });
    await this.applyPlace(group, dto, true);
    const saved = await this.groups.save(group);
    // Un nouveau groupe hérite du créneau de sa répartition (retirable ensuite, groupe par groupe).
    if (parent.programSequenceId != null) {
      await this.sequenceLinks.save(
        this.sequenceLinks.create({ groupId: saved.id, programSequenceId: parent.programSequenceId }),
      );
    }
    return saved;
  }

  /** Créneaux proposables pour lier un groupe (lecture seule, sans exiger l'accès à l'agenda). */
  async sequenceOptions() {
    const rows: {
      id: number; title: string; eventDate: string; startTime: string; endTime: string; track: string; location: string | null;
    }[] = await this.dataSource.query(
      `SELECT id, title, "eventDate"::text AS "eventDate", "startTime"::text AS "startTime", "endTime"::text AS "endTime",
              track::text AS track, location
         FROM program_sequences ORDER BY "eventDate", "startTime", id`,
    );
    return rows;
  }

  // ---- Liens groupe <-> créneau (plusieurs-à-plusieurs, indépendants) ----------

  async linkSequence(groupId: number, sequenceId: number, scope: GatheringScopeInfo) {
    this.assertGroupInScope(scope, groupId);
    await this.findGroup(groupId);
    const sequence = await this.sequences.findOneBy({ id: sequenceId });
    if (!sequence) throw new BadRequestException('Créneau de l\'agenda introuvable.');
    const existing = await this.sequenceLinks.findOneBy({ groupId, programSequenceId: sequenceId });
    if (!existing) {
      await this.sequenceLinks.save(this.sequenceLinks.create({ groupId, programSequenceId: sequenceId }));
    }
    return { linked: true, already: !!existing };
  }

  async unlinkSequence(groupId: number, sequenceId: number, scope: GatheringScopeInfo) {
    this.assertGroupInScope(scope, groupId);
    await this.sequenceLinks.delete({ groupId, programSequenceId: sequenceId });
    return { unlinked: true };
  }

  async updateGroup(id: number, dto: UpdateGroupDto, scope: GatheringScopeInfo) {
    this.assertGroupInScope(scope, id);
    const group = await this.findGroup(id);
    if (dto.name !== undefined) {
      if (!dto.name?.trim()) throw new BadRequestException('Le nom est obligatoire.');
      group.name = dto.name.trim();
    }
    if (dto.category !== undefined) group.category = dto.category;
    if (Object.prototype.hasOwnProperty.call(dto, 'capacityPersons')) {
      this.assertCapacity(dto.capacityPersons);
      group.capacityPersons = dto.capacityPersons ?? null;
    }
    if (Object.prototype.hasOwnProperty.call(dto, 'location'))
      group.location = dto.location ?? null;
    await this.applyPlace(group, { ...dto, location: group.location }, false);
    if (Object.prototype.hasOwnProperty.call(dto, 'hostingGroupId'))
      group.hostingGroupId = dto.hostingGroupId ?? null;
    if (Object.prototype.hasOwnProperty.call(dto, 'documentLinkId'))
      group.documentLinkId = dto.documentLinkId ?? null;
    if (Object.prototype.hasOwnProperty.call(dto, 'notes')) group.notes = dto.notes ?? null;
    return this.groups.save(group);
  }

  async removeGroup(id: number, scope: GatheringScopeInfo) {
    this.assertGroupInScope(scope, id);
    const group = await this.findGroup(id);
    await this.groups.remove(group);
  }

  private assertCapacity(capacity?: number | null) {
    if (capacity != null && (!Number.isInteger(capacity) || capacity < 1)) {
      throw new BadRequestException('La capacité est un entier de personnes (1 ou plus).');
    }
  }

  // ---- Dispatch des équipes ----------------------------------------------

  /** Règle des branches : un groupe TA ou ES n'accepte que les équipes de sa branche. */
  static trackAllowed(category: GatheringGroupCategory, track: ProgramSequenceTrack): boolean {
    if (category === GatheringGroupCategory.MIXTE) return true;
    return String(category) === String(track);
  }

  /**
   * Affecte une équipe entière à un groupe (jamais coupée, un seul groupe par répartition).
   * Dépassement bloquant sauf dérogation explicite sur la répartition.
   */
  async assignTeam(groupId: number, teamId: number, scope: GatheringScopeInfo) {
    this.assertGroupInScope(scope, groupId);
    return this.dataSource.transaction(async (manager) => {
      const group = await manager.findOne(GatheringGroup, { where: { id: groupId } });
      if (!group) throw new NotFoundException(`Groupe de rassemblement ${groupId} introuvable`);
      const team = await manager.findOne(Team, { where: { id: teamId } });
      if (!team) throw new BadRequestException(`Équipe ${teamId} introuvable`);
      if (!GatheringGroupsService.trackAllowed(group.category, team.track)) {
        throw new BadRequestException(
          `L'équipe « ${team.name} » (branche ${team.track}) n'entre pas dans un groupe ${group.category}.`,
        );
      }
      const existing = await manager.findOne(GatheringGroupTeam, {
        where: { teamId, repartitionId: group.repartitionId },
      });
      if (existing && existing.groupId !== groupId) {
        throw new ConflictException(
          `L'équipe « ${team.name} » est déjà dans un autre groupe de cette répartition.`,
        );
      }
      if (existing) return { assigned: true, already: true };
      const repartition = await manager.findOne(GatheringRepartition, {
        where: { id: group.repartitionId },
      });
      await this.assertCapacityRoom(manager, group, repartition!, [teamId], []);
      await manager.save(
        manager.create(GatheringGroupTeam, {
          groupId,
          teamId,
          repartitionId: group.repartitionId,
        }),
      );
      return { assigned: true };
    });
  }

  async unassignTeam(groupId: number, teamId: number, scope: GatheringScopeInfo) {
    this.assertGroupInScope(scope, groupId);
    await this.teamLinks.delete({ groupId, teamId });
    return { removed: true };
  }

  /**
   * Vérifie la capacité après ajout/retrait d'équipes, dans la transaction courante.
   * Bloquant sauf dérogation active sur la répartition.
   */
  private async assertCapacityRoom(
    manager: EntityManager,
    group: GatheringGroup,
    repartition: GatheringRepartition,
    addTeamIds: number[],
    removeTeamIds: number[],
  ) {
    if (group.capacityPersons == null || repartition.allowOverflow) return;
    const links = await manager.find(GatheringGroupTeam, { where: { groupId: group.id } });
    const kept = links.filter((l) => !removeTeamIds.includes(l.teamId)).map((l) => l.teamId);
    const all = [...kept, ...addTeamIds.filter((t) => !kept.includes(t))];
    const sizes = await this.teamSizes(all, manager);
    let persons = 0;
    for (const id of all) {
      const size = sizes.get(id);
      if (size) persons += this.teamPersons(size, repartition.countAnimators);
    }
    if (persons > group.capacityPersons) {
      throw new ConflictException(
        `Dépassement de capacité : ${persons} personnes pour ${group.capacityPersons} places dans « ${group.name} ». ` +
          'Une dérogation peut être activée sur la répartition par un niveau Gérer.',
      );
    }
  }

  /**
   * Autres groupes de rassemblement (hors répartition donnée) dont font partie les équipes.
   * Respecte la portée « ses groupes » : un groupe hors périmètre n'est pas révélé.
   */
  private async otherMemberships(
    teamIds: number[],
    excludeRepartitionId: number,
    filter: number[] | null,
  ): Promise<Map<number, OtherMembership[]>> {
    const out = new Map<number, OtherMembership[]>();
    if (!teamIds.length) return out;
    const rows: {
      teamId: number;
      groupId: number;
      groupName: string;
      category: GatheringGroupCategory;
      repartitionId: number;
      repartitionName: string;
    }[] = await this.dataSource.query(
      `SELECT l.team_id AS "teamId", g.id AS "groupId", g.name AS "groupName", g.category,
              r.id AS "repartitionId", r.name AS "repartitionName"
         FROM gathering_group_teams l
         JOIN gathering_groups g ON g.id = l.group_id
         JOIN gathering_repartitions r ON r.id = g.repartition_id
        WHERE l.team_id = ANY($1::int[]) AND l.repartition_id <> $2
        ORDER BY r.id, g.id`,
      [teamIds, excludeRepartitionId],
    );
    for (const row of rows) {
      if (filter && !filter.includes(row.groupId)) continue;
      const list = out.get(row.teamId) ?? [];
      list.push({
        groupId: row.groupId,
        groupName: row.groupName,
        category: row.category,
        repartitionId: row.repartitionId,
        repartitionName: row.repartitionName,
      });
      out.set(row.teamId, list);
    }
    return out;
  }

  private async otherGroupOptions(excludeRepartitionId: number, filter: number[] | null) {
    const rows: {
      groupId: number;
      groupName: string;
      category: GatheringGroupCategory;
      repartitionId: number;
      repartitionName: string;
    }[] = await this.dataSource.query(
      `SELECT g.id AS "groupId", g.name AS "groupName", g.category,
              r.id AS "repartitionId", r.name AS "repartitionName"
         FROM gathering_groups g JOIN gathering_repartitions r ON r.id = g.repartition_id
        WHERE g.repartition_id <> $1 ORDER BY r.id, g.id`,
      [excludeRepartitionId],
    );
    return rows.filter((r) => !filter || filter.includes(r.groupId));
  }

  /** Données du tableau de dispatch : équipes non placées + groupes avec jauges. */
  async board(repartitionId: number, scope: GatheringScopeInfo) {
    const repartition = await this.findRepartition(repartitionId);
    const filter = this.scopeFilter(scope);
    const allGroups = await this.groups.find({
      where: { repartitionId },
      order: { id: 'ASC' },
    });
    const groups = filter ? allGroups.filter((g) => filter.includes(g.id)) : allGroups;
    const { byGroup, teamIds } = await this.groupCounts(groups.map((g) => g.id));

    const placedLinks = await this.teamLinks.find({ where: { repartitionId } });
    const placedIds = new Set(placedLinks.map((l) => l.teamId));
    const allTeams = await this.teams.find({ order: { name: 'ASC' } });
    const sizes = await this.teamSizes(allTeams.map((t) => t.id));
    const others = await this.otherMemberships(
      allTeams.map((t) => t.id),
      repartitionId,
      filter,
    );
    const unplaced = allTeams
      .filter((t) => !placedIds.has(t.id))
      .map((t) => {
        const size = sizes.get(t.id) ?? { jeunes: 0, animateurs: 0 };
        return {
          id: t.id,
          name: t.name,
          track: t.track,
          jeunes: size.jeunes,
          animateurs: size.animateurs,
          persons: this.teamPersons(size, repartition.countAnimators),
          otherGroups: others.get(t.id) ?? [],
        };
      });

    const placedTeamIds = [...new Set([...teamIds.values()].flat())];
    const placedTeams = placedTeamIds.length
      ? await this.teams.find({ where: { id: In(placedTeamIds) }, order: { name: 'ASC' } })
      : [];
    const placedById = new Map(placedTeams.map((t) => [t.id, t]));

    return {
      repartition: {
        id: repartition.id,
        name: repartition.name,
        allowOverflow: repartition.allowOverflow,
        countAnimators: repartition.countAnimators,
        programSequenceId: repartition.programSequenceId,
      },
      groups: groups.map((g) => {
        const counts = byGroup.get(g.id) ?? { jeunes: 0, animateurs: 0, teamCount: 0 };
        const ownTeamIds = teamIds.get(g.id) ?? [];
        return {
          id: g.id,
          name: g.name,
          category: g.category,
          location: g.location,
          ...this.gauge(g, counts, counts.teamCount, repartition.countAnimators),
          teamIds: ownTeamIds,
          teams: ownTeamIds
            .map((id) => placedById.get(id))
            .filter((t): t is Team => !!t)
            .map((t) => {
              const size = sizes.get(t.id) ?? { jeunes: 0, animateurs: 0 };
              return {
                id: t.id,
                name: t.name,
                track: t.track,
                persons: this.teamPersons(size, repartition.countAnimators),
                otherGroups: others.get(t.id) ?? [],
              };
            }),
        };
      }),
      unplacedTeams: unplaced,
      /** Groupes des autres répartitions, pour filtrer les équipes par leurs autres appartenances. */
      otherGroups: await this.otherGroupOptions(repartitionId, filter),
    };
  }

  /**
   * Proposition automatique de dispatch (aucune écriture) : équipes les plus grosses d'abord,
   * placées dans le groupe compatible le moins chargé — répartition équilibrée entre tous les
   * groupes admissibles, avec ou sans limite (la capacité est un plafond, jamais un objectif
   * de remplissage). Les équipes qui n'entrent nulle part sont renvoyées avec la raison.
   */
  async propose(repartitionId: number, scope: GatheringScopeInfo) {
    const board = await this.board(repartitionId, scope);
    const repartition = await this.findRepartition(repartitionId);
    const groups = board.groups.map((g) => ({
      ...g,
      remaining: g.capacity == null ? Number.POSITIVE_INFINITY : g.capacity - g.persons,
    }));
    const load = new Map(groups.map((g) => [g.id, g.persons]));
    const teams = [...board.unplacedTeams].sort((a, b) => b.persons - a.persons || a.id - b.id);
    const assignments: { teamId: number; groupId: number; groupName: string }[] = [];
    const unplaced: { teamId: number; teamName: string; reason: string }[] = [];
    for (const team of teams) {
      const candidates = groups
        .filter((g) => GatheringGroupsService.trackAllowed(g.category, team.track))
        .filter((g) => team.persons <= g.remaining || repartition.allowOverflow)
        .sort((a, b) => (load.get(a.id) ?? 0) - (load.get(b.id) ?? 0) || a.id - b.id);
      const target = candidates[0];
      if (!target) {
        unplaced.push({
          teamId: team.id,
          teamName: team.name,
          reason: groups.some((g) => GatheringGroupsService.trackAllowed(g.category, team.track))
            ? 'Capacité insuffisante dans les groupes compatibles'
            : 'Aucun groupe de sa branche',
        });
        continue;
      }
      assignments.push({ teamId: team.id, groupId: target.id, groupName: target.name });
      target.remaining -= team.persons;
      load.set(target.id, (load.get(target.id) ?? 0) + team.persons);
    }
    return { assignments, unplaced };
  }

  /** Applique un ensemble d'affectations en une transaction (groupId null = retirer). */
  async apply(repartitionId: number, dto: ApplyAssignmentsDto, scope: GatheringScopeInfo) {
    if (!Array.isArray(dto.assignments) || dto.assignments.length === 0) {
      throw new BadRequestException('Aucune affectation à appliquer.');
    }
    return this.dataSource.transaction(async (manager) => {
      const repartition = await manager.findOne(GatheringRepartition, {
        where: { id: repartitionId },
      });
      if (!repartition) throw new NotFoundException(`Répartition ${repartitionId} introuvable`);
      const groups = await manager.find(GatheringGroup, { where: { repartitionId } });
      const byId = new Map(groups.map((g) => [g.id, g]));
      // Simule l'état final par groupe pour le contrôle de capacité.
      const links = await manager.find(GatheringGroupTeam, { where: { repartitionId } });
      const finalTeams = new Map<number, number[]>();
      for (const g of groups) {
        finalTeams.set(
          g.id,
          links.filter((l) => l.groupId === g.id).map((l) => l.teamId),
        );
      }
      const seen = new Set<number>();
      for (const change of dto.assignments) {
        if (!Number.isInteger(change.teamId)) {
          throw new BadRequestException('teamId invalide.');
        }
        if (seen.has(change.teamId)) {
          throw new BadRequestException(`L'équipe ${change.teamId} apparaît deux fois.`);
        }
        seen.add(change.teamId);
        if (change.groupId == null) {
          for (const [gid, list] of finalTeams) {
            finalTeams.set(
              gid,
              list.filter((t) => t !== change.teamId),
            );
          }
          continue;
        }
        const group = byId.get(change.groupId);
        if (!group) {
          throw new BadRequestException(`Groupe ${change.groupId} hors de cette répartition.`);
        }
        if (!scope.all && !scope.gatheringGroupIds.includes(change.groupId)) {
          throw new NotFoundException(`Groupe de rassemblement ${change.groupId} introuvable`);
        }
        const team = await manager.findOne(Team, { where: { id: change.teamId } });
        if (!team) throw new BadRequestException(`Équipe ${change.teamId} introuvable`);
        if (!GatheringGroupsService.trackAllowed(group.category, team.track)) {
          throw new BadRequestException(
            `L'équipe « ${team.name} » (branche ${team.track}) n'entre pas dans un groupe ${group.category}.`,
          );
        }
        for (const [gid, list] of finalTeams) {
          finalTeams.set(
            gid,
            list.filter((t) => t !== change.teamId),
          );
        }
        finalTeams.get(change.groupId)!.push(change.teamId);
      }
      // Contrôle de capacité sur l'état final (bloquant sauf dérogation).
      if (!repartition.allowOverflow) {
        for (const group of groups) {
          if (group.capacityPersons == null) continue;
          const ids = finalTeams.get(group.id) ?? [];
          const sizes = await this.teamSizes(ids);
          let persons = 0;
          for (const id of ids) {
            const size = sizes.get(id);
            if (size) persons += this.teamPersons(size, repartition.countAnimators);
          }
          if (persons > group.capacityPersons) {
            throw new ConflictException(
              `Dépassement de capacité : ${persons} personnes pour ${group.capacityPersons} places dans « ${group.name} ». ` +
                'Une dérogation peut être activée sur la répartition par un niveau Gérer.',
            );
          }
        }
      }
      // Écrit l'état final.
      for (const change of dto.assignments) {
        await manager.delete(GatheringGroupTeam, { teamId: change.teamId, repartitionId });
        if (change.groupId != null) {
          await manager.save(
            manager.create(GatheringGroupTeam, {
              groupId: change.groupId,
              teamId: change.teamId,
              repartitionId,
            }),
          );
        }
      }
      return { applied: dto.assignments.length };
    });
  }

  // ---- Équipes opérationnelles rattachées (section distincte) -------------

  async attachVolunteerTeam(groupId: number, volunteerTeamId: number, scope: GatheringScopeInfo) {
    this.assertGroupInScope(scope, groupId);
    await this.findGroup(groupId);
    const team = await this.volunteerTeams.findOneBy({ id: volunteerTeamId });
    if (!team) throw new BadRequestException('Équipe opérationnelle introuvable.');
    const existing = await this.volunteerTeamLinks.findOneBy({ groupId, volunteerTeamId });
    if (existing) return { attached: true, already: true };
    await this.volunteerTeamLinks.save(
      this.volunteerTeamLinks.create({ groupId, volunteerTeamId }),
    );
    return { attached: true };
  }

  async detachVolunteerTeam(groupId: number, volunteerTeamId: number, scope: GatheringScopeInfo) {
    this.assertGroupInScope(scope, groupId);
    await this.volunteerTeamLinks.delete({ groupId, volunteerTeamId });
    return { detached: true };
  }

  // ---- Responsables (périmètre « ses groupes ») -----------------------------

  async listManagers(groupId: number, scope: GatheringScopeInfo) {
    this.assertGroupInScope(scope, groupId);
    const rows: { user_id: number; email: string; display_name: string | null }[] =
      await this.dataSource.query(
        `SELECT m.user_id, u.email,
                NULLIF(TRIM(v."firstName" || ' ' || v."lastName"), '') AS display_name
           FROM gathering_group_managers m
           JOIN users u ON u.id = m.user_id
           LEFT JOIN volunteers v ON v.user_id = u.id
          WHERE m.group_id = $1 ORDER BY u.email`,
        [groupId],
      );
    return rows.map((r) => ({ userId: r.user_id, email: r.email, displayName: r.display_name }));
  }

  /** Remplace la liste des responsables : la nomination fixe le périmètre, pas le niveau. */
  async setManagers(groupId: number, dto: SetManagersDto, scope: GatheringScopeInfo) {
    this.assertGroupInScope(scope, groupId);
    await this.findGroup(groupId);
    if (!Array.isArray(dto.userIds) || dto.userIds.some((id) => !Number.isInteger(id))) {
      throw new BadRequestException('userIds doit être une liste d’entiers.');
    }
    const unique = [...new Set(dto.userIds)];
    if (unique.length) {
      const found: { id: number }[] = await this.dataSource.query(
        `SELECT id FROM users WHERE id = ANY($1::int[])`,
        [unique],
      );
      if (found.length !== unique.length) throw new BadRequestException('Compte introuvable.');
    }
    await this.dataSource.transaction(async (manager) => {
      await manager.delete(GatheringGroupManager, { groupId });
      for (const userId of unique) {
        await manager.save(manager.create(GatheringGroupManager, { groupId, userId }));
      }
    });
    return this.listManagers(groupId, scope);
  }

  // ---- Fiche groupe ---------------------------------------------------------

  async fiche(groupId: number, scope: GatheringScopeInfo) {
    this.assertGroupInScope(scope, groupId);
    const group = await this.groups.findOne({
      where: { id: groupId },
      relations: { hostingGroup: true, documentLink: true },
    });
    if (!group) throw new NotFoundException(`Groupe de rassemblement ${groupId} introuvable`);
    const repartition = await this.findRepartition(group.repartitionId);
    const sequence = repartition.programSequenceId
      ? await this.sequences.findOneBy({ id: repartition.programSequenceId })
      : null;

    const links = await this.teamLinks.find({ where: { groupId } });
    const teamIds = links.map((l) => l.teamId);
    const teams = teamIds.length
      ? await this.teams.find({
          where: { id: In(teamIds) },
          relations: { primaryAnimator: true, secondaryAnimator: true },
          order: { name: 'ASC' },
        })
      : [];
    // Personnes dérivées des équipes (source unique). La fiche est déjà limitée au périmètre
    // du compte (GatheringScope) : on affiche les membres de ses propres groupes.
    const people: {
      id: number;
      firstName: string;
      lastName: string;
      teamId: number;
      teamName: string;
      mejAgeGroup: string | null;
    }[] = teamIds.length
      ? await this.dataSource.query(
          `SELECT p.id, p."firstName" AS "firstName", p."lastName" AS "lastName", t.id AS "teamId", t.name AS "teamName",
                  p."mejAgeGroup" AS "mejAgeGroup"
             FROM team_participants tp
             JOIN participants p ON p.id = tp.participant_id
             JOIN teams t ON t.id = tp.team_id
            WHERE tp.team_id = ANY($1::int[])
            ORDER BY t.name, p."lastName", p."firstName", p.id`,
          [teamIds],
        )
      : [];
    const animators = teams.flatMap((t) =>
      [t.primaryAnimator, t.secondaryAnimator]
        .filter((a): a is NonNullable<typeof a> => !!a)
        .map((a) => ({
          id: a.id,
          displayName: `${a.firstName} ${a.lastName}`.trim(),
          teamId: t.id,
          teamName: t.name,
        })),
    );

    const volunteerLinks = await this.volunteerTeamLinks.find({ where: { groupId } });
    const volunteerTeams = volunteerLinks.length
      ? await this.dataSource.query(
          `SELECT vt.id, vt.name, t.label AS "typeLabel",
                  (SELECT COUNT(*) FROM volunteer_team_memberships m
                    WHERE m.volunteer_team_id = vt.id
                      AND (m."startAt" IS NULL OR m."startAt" <= CURRENT_DATE)
                      AND (m."endAt" IS NULL OR m."endAt" >= CURRENT_DATE))::int AS "memberCount"
             FROM gathering_group_volunteer_teams l
             JOIN volunteer_teams vt ON vt.id = l.volunteer_team_id
             LEFT JOIN volunteer_team_types t ON t.id = vt.type_id
            WHERE l.group_id = $1 ORDER BY vt.name`,
          [groupId],
        )
      : [];

    const teamSizesMap = await this.teamSizes(teamIds);
    const { byGroup } = await this.groupCounts([groupId]);
    const counts = byGroup.get(groupId) ?? { jeunes: 0, animateurs: 0, teamCount: 0 };
    const gauge = this.gauge(group, counts, counts.teamCount, repartition.countAnimators);

    return {
      id: group.id,
      name: group.name,
      category: group.category,
      location: group.location,
      placeId: group.placeId ?? null,
      roomId: group.roomId ?? null,
      notes: group.notes,
      ...gauge,
      repartition: {
        id: repartition.id,
        name: repartition.name,
        allowOverflow: repartition.allowOverflow,
        countAnimators: repartition.countAnimators,
      },
      sequences: (await this.groupSequences([group.id])).get(group.id) ?? [],
      sequence: sequence
        ? {
            id: sequence.id,
            title: sequence.title,
            eventDate: sequence.eventDate,
            startTime: sequence.startTime,
            endTime: sequence.endTime,
            track: sequence.track,
            location: sequence.location,
          }
        : null,
      hostingGroup: group.hostingGroup
        ? { id: group.hostingGroup.id, name: group.hostingGroup.name }
        : null,
      documentLink: group.documentLink
        ? { id: group.documentLink.id, title: group.documentLink.title, url: group.documentLink.url }
        : null,
      teams: teams.map((t) => {
        const size = teamSizesMap.get(t.id) ?? { jeunes: 0, animateurs: 0 };
        return {
          id: t.id,
          name: t.name,
          track: t.track,
          ...size,
          persons: this.teamPersons(size, repartition.countAnimators),
        };
      }),
      people,
      animators,
      volunteerTeams,
      managers: await this.listManagers(groupId, scope),
      alerts: (await this.alertsForRepartition(repartition.id)).filter((a) => a.groupId === groupId),
    };
  }

  // ---- Alertes ----------------------------------------------------------------

  /**
   * Alertes d'une répartition : dépassement, groupe presque complet, équipe sans branche
   * renseignée, et chevauchement d'horaires quand une même équipe est dans deux
   * répartitions liées à des événements de l'agenda qui se chevauchent.
   */
  async alertsForRepartition(repartitionId: number): Promise<GatheringAlert[]> {
    const repartition = await this.findRepartition(repartitionId);
    const groups = await this.groups.find({ where: { repartitionId } });
    const { byGroup, teamIds } = await this.groupCounts(groups.map((g) => g.id));
    const alerts: GatheringAlert[] = [];
    for (const group of groups) {
      const counts = byGroup.get(group.id) ?? { jeunes: 0, animateurs: 0, teamCount: 0 };
      const gauge = this.gauge(group, counts, counts.teamCount, repartition.countAnimators);
      if (gauge.overflow) {
        alerts.push({
          kind: 'OVERFLOW',
          groupId: group.id,
          message: `« ${group.name} » dépasse sa capacité : ${gauge.persons} personnes pour ${gauge.capacity} places.`,
        });
      } else if (gauge.capacity != null && gauge.persons === gauge.capacity) {
        alerts.push({
          kind: 'FULL',
          groupId: group.id,
          message: `« ${group.name} » est complet : ${gauge.persons}/${gauge.capacity}.`,
        });
      } else if (gauge.almostFull) {
        alerts.push({
          kind: 'ALMOST_FULL',
          groupId: group.id,
          message: `« ${group.name} » est presque complet : ${gauge.persons}/${gauge.capacity}.`,
        });
      }
    }
    const assignedTeamIds = [...new Set([...teamIds.values()].flat())];
    if (assignedTeamIds.length) {
      const teams = await this.teams.find({ where: { id: In(assignedTeamIds) } });
      for (const team of teams) {
        if (team.track === ProgramSequenceTrack.COMMON) {
          const groupId = [...teamIds.entries()].find(([, ids]) =>
            ids.includes(team.id),
          )?.[0];
          alerts.push({
            kind: 'TEAM_WITHOUT_TRACK',
            groupId: groupId ?? 0,
            teamId: team.id,
            teamName: team.name,
            message: `L'équipe « ${team.name} » n'a pas de branche renseignée (TA ou ES).`,
          });
        }
      }
      // Chevauchement : même équipe dans une autre répartition liée à un événement qui
      // chevauche celui de cette répartition (détectable seulement avec un horaire).
      const overlaps: {
        group_id: number;
        team_id: number;
        team_name: string;
        other_repartition_id: number;
        other_name: string;
        other_group_name: string;
        title: string;
        other_title: string;
      }[] = await this.dataSource.query(
        `SELECT DISTINCT l1.group_id, l1.team_id, t.name AS team_name,
                r2.id AS other_repartition_id, r2.name AS other_name, g2.name AS other_group_name,
                s1.title AS title, s2.title AS other_title
           FROM gathering_group_teams l1
           JOIN teams t ON t.id = l1.team_id
           JOIN gathering_group_sequences gs1 ON gs1.group_id = l1.group_id
           JOIN program_sequences s1 ON s1.id = gs1.program_sequence_id
           JOIN gathering_group_teams l2 ON l2.team_id = l1.team_id AND l2.repartition_id <> l1.repartition_id
           JOIN gathering_groups g2 ON g2.id = l2.group_id
           JOIN gathering_group_sequences gs2 ON gs2.group_id = l2.group_id
           JOIN program_sequences s2 ON s2.id = gs2.program_sequence_id
           JOIN gathering_repartitions r2 ON r2.id = l2.repartition_id
          WHERE l1.repartition_id = $1
            AND s2."eventDate" = s1."eventDate"
            AND s2."startTime" < s1."endTime" AND s1."startTime" < s2."endTime"
          ORDER BY t.name`,
        [repartitionId],
      );
      for (const row of overlaps) {
        alerts.push({
          kind: 'SEQUENCE_OVERLAP',
          groupId: row.group_id,
          teamId: row.team_id,
          teamName: row.team_name,
          repartitionId,
          otherRepartitionId: row.other_repartition_id,
          otherGroupName: row.other_group_name,
          sequenceTitle: row.title,
          otherSequenceTitle: row.other_title,
          message: `L'équipe « ${row.team_name} » est aussi dans « ${row.other_group_name} » (${row.other_name}) : ${row.title === row.other_title ? `même créneau « ${row.title} »` : `« ${row.title} » chevauche « ${row.other_title} »`}.`,
        });
      }
    }
    return alerts;
  }

  /** Répartitions rattachées à un événement de l'agenda (fiche événement, planning). */
  async forSequence(sequenceId: number, scope: GatheringScopeInfo) {
    const linked: { group_id: number }[] = await this.dataSource.query(
      `SELECT group_id FROM gathering_group_sequences WHERE program_sequence_id = $1`,
      [sequenceId],
    );
    const filter = this.scopeFilter(scope);
    const linkedIds = linked.map((l) => l.group_id).filter((id) => !filter || filter.includes(id));
    const groups = linkedIds.length ? await this.groups.find({ where: { id: In(linkedIds) }, order: { id: 'ASC' } }) : [];
    const repartitions = groups.length
      ? await this.repartitions.find({
          where: { id: In([...new Set(groups.map((g) => g.repartitionId))]) },
          order: { id: 'ASC' },
        })
      : [];
    const { byGroup } = await this.groupCounts(groups.map((g) => g.id));
    return repartitions.map((r) => ({
      id: r.id,
      name: r.name,
      allowOverflow: r.allowOverflow,
      countAnimators: r.countAnimators,
      groups: groups
        .filter((g) => g.repartitionId === r.id)
        .map((g) => {
          const counts = byGroup.get(g.id) ?? { jeunes: 0, animateurs: 0, teamCount: 0 };
          return {
            id: g.id,
            name: g.name,
            category: g.category,
            location: g.location,
            ...this.gauge(g, counts, counts.teamCount, r.countAnimators),
          };
        }),
    }));
  }

  private async findRepartition(id: number): Promise<GatheringRepartition> {
    const repartition = await this.repartitions.findOneBy({ id });
    if (!repartition) throw new NotFoundException(`Répartition ${id} introuvable`);
    return repartition;
  }

  private async findGroup(id: number): Promise<GatheringGroup> {
    const group = await this.groups.findOneBy({ id });
    if (!group) throw new NotFoundException(`Groupe de rassemblement ${id} introuvable`);
    return group;
  }
}
