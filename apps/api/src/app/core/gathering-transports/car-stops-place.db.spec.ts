import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { CarStopsPlace1791600000000 } from '../../../database/migrations/1791600000000-CarStopsPlace';

const schema = `
  CREATE TABLE places(id SERIAL PRIMARY KEY, name text);
  CREATE TABLE place_rooms(id SERIAL PRIMARY KEY, place_id int NOT NULL REFERENCES places(id), name text, UNIQUE (id, place_id));
  CREATE TABLE gathering_car_stops(id SERIAL PRIMARY KEY, car_id int, "orderIndex" int, label varchar(200), "time" varchar(5));
  INSERT INTO places(name) VALUES ('Lieu A'), ('Lieu B');
  INSERT INTO place_rooms(place_id, name) VALUES (1, 'Salle A1'), (2, 'Salle B1');
  INSERT INTO gathering_car_stops(car_id, "orderIndex", label, "time") VALUES (1, 0, 'Texte libre existant', '08:00');`;

const runner = (pg: PGlite) => ({ query: (sql: string) => pg.exec(sql) }) as never;

describe('migration CarStopsPlace : arrêts de car liés à un lieu', () => {
  it('base existante : arrêts conservés avec lien nul, rejouable, salle forcément du lieu, aller-retour', async () => {
    const pg = new PGlite();
    try {
      await pg.exec(schema);
      const m = new CarStopsPlace1791600000000();
      await m.up(runner(pg));
      await m.up(runner(pg)); // idempotente
      expect((await pg.query(`SELECT label, place_id, room_id FROM gathering_car_stops`)).rows).toEqual([
        { label: 'Texte libre existant', place_id: null, room_id: null },
      ]);
      await pg.exec(`INSERT INTO gathering_car_stops(car_id, "orderIndex", label, place_id, room_id) VALUES (1, 1, 'ok', 1, 1)`);
      await expect(
        pg.exec(`INSERT INTO gathering_car_stops(car_id, "orderIndex", label, place_id, room_id) VALUES (1, 2, 'mauvaise salle', 1, 2)`),
      ).rejects.toThrow();
      await m.down(runner(pg));
      expect((await pg.query(`SELECT count(*)::int AS n FROM gathering_car_stops`)).rows[0]).toEqual({ n: 2 });
      await m.up(runner(pg));
      expect((await pg.query(`SELECT count(*)::int AS n FROM gathering_car_stops WHERE place_id IS NOT NULL`)).rows[0]).toEqual({ n: 0 });
    } finally {
      await pg.close();
    }
  });
});
