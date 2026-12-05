import { BadGatewayException, BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { RoutingService } from './routing.service';

const ok = (coords: [number, number][]) => ({
  ok: true, status: 200,
  json: async () => ({ code: 'Ok', routes: [{ distance: 812.4, geometry: { coordinates: coords } }] }),
});

const okWithLegs = () => ({
  ok: true, status: 200,
  json: async () => ({
    code: 'Ok',
    routes: [{
      distance: 812.4,
      geometry: { coordinates: [[4.38, 45.43], [4.39, 45.44], [4.40, 45.44]] },
      legs: [
        { steps: [
          { name: 'Rue des Roses', distance: 300, geometry: { coordinates: [[4.38, 45.43], [4.385, 45.435]] } },
          { name: '', distance: 12, geometry: { coordinates: [[4.385, 45.435], [4.39, 45.44]] } },
        ] },
        { steps: [
          { name: '', distance: 100, geometry: { coordinates: [[4.39, 45.44], [4.40, 45.44]] } },
        ] },
      ],
    }],
  }),
});

function make(fetchImpl: RoutingService['fetchImpl']) {
  const s = new RoutingService();
  s.fetchImpl = fetchImpl;
  s.sleep = async () => undefined;
  return s;
}

describe('RoutingService', () => {
  it('renvoie le tracé calé et met en cache', async () => {
    const f = vi.fn(async () => ok([[4.38, 45.43], [4.39, 45.44]]));
    const s = make(f as never);
    const a = await s.snap([[4.38, 45.43], [4.39, 45.44]]);
    const b = await s.snap([[4.38, 45.43], [4.39, 45.44]]);
    expect(a.distanceM).toBe(812);
    expect(b).toEqual(a);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('renvoie le nom de rue principal et le tracé de chaque tronçon', async () => {
    const s = make((async () => okWithLegs()) as never);
    const r = await s.snap([[4.38, 45.43], [4.39, 45.44], [4.40, 45.44]]);
    expect(r.legs).toHaveLength(2);
    expect(r.legs[0].name).toBe('Rue des Roses');
    expect(r.legs[0].coordinates).toEqual([[4.38, 45.43], [4.385, 45.435], [4.39, 45.44]]);
    expect(r.legs[1].name).toBe('Chemin sans nom');
    expect(r.legs[1].coordinates).toEqual([[4.39, 45.44], [4.40, 45.44]]);
  });

  it('refuse moins de deux points et trop de points', async () => {
    const s = make(vi.fn() as never);
    await expect(s.snap([[4, 45]])).rejects.toBeInstanceOf(BadRequestException);
    await expect(s.snap(Array.from({ length: 26 }, (_, i) => [4 + i / 1000, 45] as [number, number]))).rejects.toBeInstanceOf(BadRequestException);
  });

  it('échoue en 502 si le service est en panne, sans rien inventer', async () => {
    const s = make((async () => ({ ok: false, status: 500, json: async () => ({}) })) as never);
    await expect(s.snap([[4, 45], [4.01, 45]])).rejects.toBeInstanceOf(BadGatewayException);
    const t = make((async () => { throw new Error('réseau'); }) as never);
    await expect(t.snap([[4, 45], [4.01, 45]])).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('échoue si aucun chemin n\'est trouvé', async () => {
    const s = make((async () => ({ ok: true, status: 200, json: async () => ({ code: 'NoRoute' }) })) as never);
    await expect(s.snap([[4, 45], [4.01, 45]])).rejects.toBeInstanceOf(BadGatewayException);
  });
});
