import { BadGatewayException, BadRequestException, Injectable } from '@nestjs/common';

type Fetch = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface SnappedRoute {
  coordinates: [number, number][];
  distanceM: number;
}

const MIN_GAP_MS = 1100; // serveurs FOSSGIS : 1 requête/s au maximum
const CACHE_TTL_MS = 7 * 24 * 3600 * 1000;
const CACHE_MAX = 300;
export const MAX_WAYPOINTS = 25;

/**
 * Caler un tracé sur les rues piétonnes via OSRM (serveur FOSSGIS, profil « foot »), côté serveur uniquement.
 * Une demande = un clic explicite de l'utilisateur (jamais automatique). File unique à 1 requête/s,
 * cache, User-Agent identifiant l'appli. Remplaçable par ROUTING_URL (OSRM ou compatible).
 * Le résultat est le plus court chemin piéton, pas un chemin sûr : il se valide à pied.
 * En cas de panne, l'appel échoue (502) et le tracé à la main reste utilisable tel quel.
 */
@Injectable()
export class RoutingService {
  private readonly baseUrl = (process.env['ROUTING_URL'] ?? 'https://routing.openstreetmap.de/routed-foot').replace(/\/$/, '');
  private readonly userAgent =
    process.env['GEOCODER_USER_AGENT'] ?? 'AllegriaIntranet/1.0 (+https://github.com/manudss/intranet-allegria-2027)';
  private readonly cache = new Map<string, { at: number; value: SnappedRoute }>();
  private queue: Promise<unknown> = Promise.resolve();
  private lastCall = 0;

  fetchImpl: Fetch = (url, init) => fetch(url, init) as never;
  now: () => number = () => Date.now();
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms));

  async snap(waypoints: [number, number][]): Promise<SnappedRoute> {
    if (waypoints.length < 2) throw new BadRequestException('Deux points au moins.');
    if (waypoints.length > MAX_WAYPOINTS) throw new BadRequestException(`${MAX_WAYPOINTS} points au plus : gardez les points de passage clés.`);
    for (const p of waypoints) {
      const ok = Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;
      if (!ok) throw new BadRequestException('Chaque point est [longitude, latitude].');
    }
    const key = waypoints.map((p) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`).join(';');
    const hit = this.cache.get(key);
    if (hit && this.now() - hit.at < CACHE_TTL_MS) return hit.value;
    const run = this.queue.then(() => this.call(key));
    this.queue = run.catch(() => undefined);
    const value = await run;
    if (this.cache.size >= CACHE_MAX) this.cache.delete(this.cache.keys().next().value as string);
    this.cache.set(key, { at: this.now(), value });
    return value;
  }

  private async call(key: string): Promise<SnappedRoute> {
    const wait = this.lastCall + MIN_GAP_MS - this.now();
    if (wait > 0) await this.sleep(wait);
    this.lastCall = this.now();
    const url = `${this.baseUrl}/route/v1/foot/${key}?overview=full&geometries=geojson&steps=false`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10000);
    try {
      const res = await this.fetchImpl(url, { headers: { 'User-Agent': this.userAgent, Accept: 'application/json' }, signal: ctrl.signal });
      if (!res.ok) throw new BadGatewayException('Service de calcul d\'itinéraire indisponible.');
      const body = (await res.json()) as {
        code?: string;
        routes?: { distance?: number; geometry?: { coordinates?: [number, number][] } }[];
      };
      const r = body.routes?.[0];
      const coords = r?.geometry?.coordinates;
      if (body.code !== 'Ok' || !coords || coords.length < 2) throw new BadGatewayException('Aucun chemin piéton trouvé entre ces points.');
      return {
        coordinates: coords.map((c) => [Math.round(c[0] * 1e6) / 1e6, Math.round(c[1] * 1e6) / 1e6] as [number, number]),
        distanceM: Math.round(r?.distance ?? 0),
      };
    } catch (e) {
      if (e instanceof BadGatewayException) throw e;
      throw new BadGatewayException('Service de calcul d\'itinéraire indisponible.');
    } finally {
      clearTimeout(timer);
    }
  }
}
