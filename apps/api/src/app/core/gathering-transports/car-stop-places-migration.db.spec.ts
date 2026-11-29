import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { CarStopPlaces1791510000000 } from '../../../database/migrations/1791510000000-CarStopPlaces';

const runner = (pg: PGlite) => ({ query: (sql: string) => pg.exec(sql) }) as never;
// Base minimale : tables des lieux (telles que créées par CreatePlaces) et des arrêts déjà remplis.
const base = `
  CREATE TABLE places(id SERIAL PRIMARY KEY, name text);
  CREATE TABLE place_rooms(id SERIAL PRIMARY KEY, place_id int NOT NULL REFERENCES places(id), name text, CONSTRAINT "UQ_place_rooms_id_place" UNIQUE (id, place_id));
  CREATE TABLE gathering_car_stops(id SERIAL PRIMARY KEY, label varchar(200) NOT NULL, "orderIndex" int, time text);
  INSERT INTO places(name) VALUES ('Gare'), ('Halle');
  INSERT INTO place_rooms(place_id, name) VALUES (1, 'Hall'), (2, 'Salle');
  INSERT INTO gathering_car_stops(label) VALUES ('Gare routiere'), ('Texte libre');`;

describe('migration CarStopPlaces (additive)', () => {
  it('base existante : données intactes, colonnes nulles, salle d\'un autre lieu refusée, aller-retour propre', async () => {
    const pg = new PGlite();
    try {
      await pg.exec(base);
      const m = new CarStopPlaces1791510000000();
      await m.up(runner(pg));
      expect((await pg.query(`SELECT label, place_id, room_id FROM gathering_car_stops ORDER BY id`)).rows).toEqual([
        { label: 'Gare routiere', place_id: null, room_id: null },
        { label: 'Texte libre', place_id: null, room_id: null },
      ]);
      await pg.exec(`UPDATE gathering_car_stops SET place_id = 1, room_id = 1 WHERE id = 1`);
      await expect(pg.exec(`UPDATE gathering_car_stops SET place_id = 1, room_id = 2 WHERE id = 2`)).rejects.toThrow();
      await m.down(runner(pg));
      const cols = (await pg.query<{ column_name: string }>(`SELECT column_name FROM information_schema.columns WHERE table_name='gathering_car_stops'`)).rows.map((r) => r.column_name);
      expect(cols).not.toContain('place_id');
      expect(cols).not.toContain('room_id');
      expect((await pg.query(`SELECT count(*)::int AS n FROM gathering_car_stops`)).rows[0]).toEqual({ n: 2 });
    } finally {
      await pg.close();
    }
  });
});
