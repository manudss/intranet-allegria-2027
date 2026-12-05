import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Place, ProgramSequence, Trajet, TrajetGeometry, TrajetStatus } from '../entities';
import { computeMetrics } from './trajet-metrics';
import { SaveTrajetDto } from './trajets.types';

function toGeometry(coordinates: [number, number][] | null | undefined): TrajetGeometry | null {
  if (!coordinates || coordinates.length === 0) return null;
  for (const p of coordinates) {
    const ok =
      Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]) &&
      Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;
    if (!ok) throw new BadRequestException('Tracé invalide : chaque point est [longitude, latitude].');
  }
  if (coordinates.length < 2) throw new BadRequestException('Un tracé demande au moins deux points.');
  return { type: 'LineString', coordinates };
}

const MAX_WAYPOINTS = 25;

function toWaypoints(waypoints: [number, number][] | null | undefined): [number, number][] | null {
  if (!waypoints) return null;
  for (const p of waypoints) {
    const ok =
      Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]) &&
      Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;
    if (!ok) throw new BadRequestException('Points de passage invalides : chaque point est [longitude, latitude].');
  }
  if (waypoints.length < 2) throw new BadRequestException('Un tracé calé demande au moins deux points de passage.');
  if (waypoints.length > MAX_WAYPOINTS) throw new BadRequestException(`${MAX_WAYPOINTS} points de passage au plus.`);
  return waypoints;
}

@Injectable()
export class TrajetsService {
  constructor(
    @InjectRepository(Trajet) private readonly trajets: Repository<Trajet>,
    @InjectRepository(Place) private readonly places: Repository<Place>,
    @InjectRepository(ProgramSequence) private readonly sequences: Repository<ProgramSequence>,
  ) {}

  private view(t: Trajet) {
    return {
      id: t.id,
      name: t.name,
      status: t.status,
      fromPlaceId: t.fromPlaceId,
      fromPlaceName: t.fromPlace?.name ?? null,
      toPlaceId: t.toPlaceId,
      toPlaceName: t.toPlace?.name ?? null,
      geometry: t.geometry,
      waypoints: t.waypoints ?? null,
      steps: t.steps ?? [],
      vigilances: t.vigilances ?? [],
      posts: t.posts ?? [],
      walkSpeedKmh: t.walkSpeedKmh,
      marginMinutes: t.marginMinutes,
      distanceM: t.distanceM,
      walkMinutes: t.walkMinutes,
      durationMinutes: t.durationMinutes,
      notes: t.notes,
      updatedAt: t.updatedAt,
    };
  }

  /** Lieux pour le sélecteur et la carte du tracé : nom et point GPS seulement. */
  async placeChoices() {
    const rows = await this.places.find({ where: { isActive: true }, order: { name: 'ASC' } });
    return rows.map((p) => ({ id: p.id, name: p.name, latitude: p.latitude, longitude: p.longitude }));
  }

  async list() {
    const rows = await this.trajets.find({ relations: { fromPlace: true, toPlace: true }, order: { name: 'ASC' } });
    const counts = await this.sequences
      .createQueryBuilder('s')
      .select('s.trajet_id', 'trajetId')
      .addSelect('COUNT(*)', 'n')
      .where('s.trajet_id IS NOT NULL')
      .groupBy('s.trajet_id')
      .getRawMany<{ trajetId: number; n: string }>();
    const byId = new Map(counts.map((c) => [Number(c.trajetId), Number(c.n)]));
    return rows.map((t) => ({ ...this.view(t), sequenceCount: byId.get(t.id) ?? 0 }));
  }

  private async load(id: number): Promise<Trajet> {
    const t = await this.trajets.findOne({ where: { id }, relations: { fromPlace: true, toPlace: true } });
    if (!t) throw new NotFoundException('Trajet introuvable.');
    return t;
  }

  async get(id: number) {
    const t = await this.load(id);
    const linked = await this.sequences.find({ where: { trajetId: id }, order: { eventDate: 'ASC', startTime: 'ASC' } });
    return {
      ...this.view(t),
      sequences: linked.map((s) => ({
        id: s.id, title: s.title, eventDate: s.eventDate, startTime: s.startTime, durationMinutes: s.durationMinutes,
      })),
    };
  }

  private async assertPlaces(fromId: number, toId: number): Promise<void> {
    if (fromId === toId) throw new BadRequestException('Le départ et l\'arrivée doivent être deux lieux différents.');
    const n = await this.places.createQueryBuilder('p').where('p.id IN (:...ids)', { ids: [fromId, toId] }).getCount();
    if (n !== 2) throw new BadRequestException('Lieu introuvable.');
  }

  private apply(t: Trajet, dto: SaveTrajetDto): void {
    t.name = dto.name.trim();
    t.fromPlaceId = dto.fromPlaceId;
    t.toPlaceId = dto.toPlaceId;
    if (dto.status !== undefined) t.status = dto.status;
    if (dto.coordinates !== undefined) t.geometry = toGeometry(dto.coordinates);
    if (dto.waypoints !== undefined) t.waypoints = toWaypoints(dto.waypoints);
    if (dto.steps !== undefined) t.steps = dto.steps.map((s) => s.trim()).filter(Boolean);
    if (dto.vigilances !== undefined) {
      t.vigilances = dto.vigilances.map((v) => ({
        latitude: v.latitude, longitude: v.longitude, label: v.label.trim(), note: v.note?.trim() || null,
      }));
    }
    if (dto.posts !== undefined) {
      t.posts = dto.posts.map((v) => ({
        latitude: v.latitude, longitude: v.longitude, label: v.label.trim(),
        volunteersNeeded: v.volunteersNeeded, instruction: v.instruction?.trim() || null,
      }));
    }
    if (dto.walkSpeedKmh !== undefined) t.walkSpeedKmh = dto.walkSpeedKmh;
    if (dto.marginMinutes !== undefined) t.marginMinutes = dto.marginMinutes;
    if (dto.notes !== undefined) t.notes = dto.notes?.trim() || null;
    // Durée toujours recalculée du tracé enregistré, de l'allure et de la marge (jamais saisie à la main).
    const m = computeMetrics(t.geometry, t.walkSpeedKmh, t.marginMinutes);
    t.distanceM = m.distanceM;
    t.walkMinutes = m.walkMinutes;
    t.durationMinutes = m.durationMinutes;
  }

  async create(dto: SaveTrajetDto) {
    await this.assertPlaces(dto.fromPlaceId, dto.toPlaceId);
    const t = this.trajets.create({
      status: TrajetStatus.DRAFT, steps: [], vigilances: [], posts: [], geometry: null, waypoints: null, walkSpeedKmh: 3, marginMinutes: 10, notes: null,
    });
    this.apply(t, dto);
    const saved = await this.trajets.save(t);
    return this.get(saved.id);
  }

  async update(id: number, dto: SaveTrajetDto) {
    const t = await this.load(id);
    await this.assertPlaces(dto.fromPlaceId, dto.toPlaceId);
    this.apply(t, dto);
    await this.trajets.save(t);
    return this.get(id);
  }

  async remove(id: number) {
    await this.load(id);
    // Les créneaux liés perdent leur lien (ON DELETE SET NULL), ils ne sont pas supprimés.
    await this.trajets.delete(id);
    return { deleted: true };
  }

  async linkSequence(id: number, sequenceId: number) {
    await this.load(id);
    const r = await this.sequences.update({ id: sequenceId }, { trajetId: id });
    if (!r.affected) throw new NotFoundException('Créneau introuvable.');
    return this.get(id);
  }

  async unlinkSequence(id: number, sequenceId: number) {
    const r = await this.sequences.update({ id: sequenceId, trajetId: id }, { trajetId: null });
    if (!r.affected) throw new NotFoundException('Ce créneau n\'est pas lié à ce trajet.');
    return this.get(id);
  }
}
