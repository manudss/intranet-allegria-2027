import { PGlite } from '@electric-sql/pglite';
import { ConflictException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { describe, expect, it } from 'vitest';
import * as entities from '../entities';
import { ProgramRecalcService } from './program-recalc.service';
import { PlacesService } from '../places/places.service';
import { ProgramService } from './program.service';

/**
 * PGlite (PostgreSQL réel en WASM : ni le service postgres:17 de la CI, ni la base hébergée) derrière la vraie pile TypeORM
 * (vraies entités, vrais noms de colonnes, vraie transaction), données fictives.
 */
function pgliteDriver(db: PGlite) {
  class Client {
    async query(text: string, values?: unknown[], cb?: (e: Error | null, r?: unknown) => void) {
      if (typeof values === 'function') { cb = values as never; values = undefined; }
      try {
        const r = await db.query(text, (values ?? []) as never[], { rowMode: 'object' });
        const res = { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length, command: text.trim().split(/\s+/)[0].toUpperCase(), fields: r.fields };
        if (cb) { cb(null, res); return undefined; }
        return res;
      } catch (e) {
        if (cb) { cb(e as Error); return undefined; }
        throw e;
      }
    }
    on() { return this; }
    off() { return this; }
    removeListener() { return this; }
    release() { return undefined; }
  }
  class Pool {
    on() { return this; }
    connect(cb: (e: Error | null, c?: Client, release?: () => void) => void) { cb(null, new Client(), () => undefined); }
    async end() { return undefined; }
  }
  return { Pool, Client, defaults: {}, types: { setTypeParser() { return undefined; }, builtins: {} } };
}

describe('updateSequence : déplacement de ligne sur SQL réel', () => {
  it('déplace, reconnecte l\'ancien voisin, journalise ; refus sans écriture (PGlite + TypeORM)', async () => {
    const db = new PGlite();
    const ds = new DataSource({
      type: 'postgres',
      driver: pgliteDriver(db),
      entities: Object.values(entities).filter((e) => typeof e === 'function'),
      synchronize: true,
    } as never);
    try {
      await ds.initialize();
      await db.exec('CREATE TABLE IF NOT EXISTS program_shift_bindings(sequence_id int, shift_id int)');
      const { Place, PlaceRoom, ProgramSequence, ProgramChangeLog, ProgramSequenceStatus } = entities as never as Record<string, any>;
      await db.exec("INSERT INTO users(id,email,\"passwordHash\") VALUES (7,'coord@allegria.local','x')");
      const places = ds.getRepository(Place);
      await places.insert([{ name: 'Gymnase' }, { name: 'Cour' }]);
      const gym = (await places.findOneByOrFail({ name: 'Gymnase' })).id as number;
      const cour = (await places.findOneByOrFail({ name: 'Cour' })).id as number;
      const D = '2027-10-31';
      const mk = (id: number, location: string, start: string, end: string, prev: number | null, extra: object = {}) => ({
        id, eventDate: D, location, title: `Seq ${id}`, startTime: start, durationMinutes: 60, endTime: end,
        status: ProgramSequenceStatus.MOBILE, previousSequenceId: prev, ...extra,
      });
      const seqs = ds.getRepository(ProgramSequence);
      await seqs.insert([
        mk(1, 'Grande salle', '08:00', '09:00', null), mk(2, 'Grande salle', '09:00', '10:00', 1), mk(3, 'Grande salle', '10:00', '11:00', 2),
        mk(10, 'Gymnase', '07:00', '08:00', null),
        mk(20, 'Annexe', '12:00', '13:00', null, { anchorSequenceId: 1 }),
      ]);
      const idOf = async (title: string) => (await seqs.findOneByOrFail({ title })).id as number;
      const [g10, a20] = [await idOf('Seq 10'), await idOf('Seq 20')];
      const placesSvc = new PlacesService(places, ds.getRepository(PlaceRoom), {} as never, {} as never, ds);
      const timing = { lock: async () => undefined, assertMembership: async () => undefined };
      const svc = new ProgramService(ds, new ProgramRecalcService(), timing as never, placesSvc);
      const user = { id: 7, email: 'coord@allegria.local', roles: ['COORDINATOR'] };
      const row = async (id: number) => (await seqs.findOneByOrFail({ id })) as Record<string, unknown>;

      // Simulation : aucune écriture.
      expect(await svc.updateSequence(user, 2, { placeId: cour, dryRun: true })).toMatchObject({ dryRun: true, move: true, to: 'Cour' });
      expect(await row(2)).toMatchObject({ location: 'Grande salle', previousSequenceId: 1, placeId: null });

      // Déplacement du milieu de ligne vers une ligne vide : voisin reconnecté, horaires gardés, journal écrit.
      await svc.updateSequence(user, 2, { placeId: cour });
      expect(await row(2)).toMatchObject({ location: 'Cour', placeId: cour, previousSequenceId: null, startTime: '09:00', endTime: '10:00' });
      expect((await row(3)).previousSequenceId).toBe(1);
      const logs = await ds.getRepository(ProgramChangeLog).find();
      expect(logs).toHaveLength(1);
      expect(String(logs[0].comment)).toContain('« Grande salle » → « Cour »');

      // Ajout en fin de ligne non vide (Gymnase finit à 08:00, la séquence 3 commence à 10:00).
      await svc.updateSequence(user, 3, { placeId: gym });
      expect(await row(3)).toMatchObject({ location: 'Gymnase', previousSequenceId: g10, placeId: gym });

      // Refus : sans aucune écriture supplémentaire (séquence 1 porte une branche ancrée, séquence 20 est ancrée).
      const before = (await ds.getRepository(ProgramChangeLog).find()).length;
      await expect(svc.updateSequence(user, 1, { placeId: cour })).rejects.toBeInstanceOf(ConflictException);
      await expect(svc.updateSequence(user, a20, { placeId: cour })).rejects.toBeInstanceOf(ConflictException);
      expect(await row(1)).toMatchObject({ location: 'Grande salle', placeId: null });
      expect(await row(a20)).toMatchObject({ location: 'Annexe', anchorSequenceId: 1 });
      expect((await ds.getRepository(ProgramChangeLog).find()).length).toBe(before);

      // Séquence pilotant un horaire bénévole : refusée.
      await db.exec(`INSERT INTO program_shift_bindings VALUES (${g10}, 1)`);
      await expect(svc.updateSequence(user, g10, { placeId: cour })).rejects.toThrow(/horaires bénévoles/);
    } finally {
      await db.close();
    }
  }, 60000);
});
