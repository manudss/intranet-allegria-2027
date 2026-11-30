import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { CreatePlaces1791500000000 } from '../../../database/migrations/1791500000000-CreatePlaces';
import { PlacesService } from './places.service';

/** PGlite (PostgreSQL réel en WASM, ni le service postgres:17 de la CI ni la base hébergée), schéma créé par la vraie migration, données fictives. */
describe('équipes du lieu : SQL réel des ajouts/retraits unitaires', () => {
  it('ON CONFLICT DO NOTHING idempotent, DELETE ciblé, FK vers lieu et équipe, deux ajouts concurrents sans perte', async () => {
    const db = new PGlite();
    try {
      const qr = { query: async (sql: string) => (await db.query(sql)).rows } as never;
      await db.exec(`
        CREATE TYPE program_sequence_track_enum AS ENUM('TA','ES','COMMON');
        CREATE TABLE volunteers(id serial PRIMARY KEY);
        CREATE TABLE volunteer_teams(id serial PRIMARY KEY);
        CREATE TABLE program_sequences(id serial PRIMARY KEY, location varchar(150) NOT NULL);
        CREATE TABLE volunteer_missions(id serial PRIMARY KEY, location varchar(200));
        CREATE TABLE volunteer_shifts(id serial PRIMARY KEY, location varchar(200));
        CREATE TABLE gathering_groups(id serial PRIMARY KEY, location varchar(200));
        CREATE TABLE access_rules(id serial PRIMARY KEY, subject_kind varchar(20) NOT NULL, subject_key varchar(80) NOT NULL, module varchar(60) NOT NULL, level varchar(10) NOT NULL, scope varchar(20) NOT NULL DEFAULT 'ALL', CONSTRAINT uq UNIQUE(subject_kind, subject_key, module));
      `);
      await new CreatePlaces1791500000000().up(qr);
      await db.exec(`INSERT INTO places(name) VALUES ('Lycée Fictif'); INSERT INTO volunteer_teams DEFAULT VALUES; INSERT INTO volunteer_teams DEFAULT VALUES; INSERT INTO volunteer_teams DEFAULT VALUES;`);

      const dataSource = { query: async (sql: string, p: unknown[] = []) => (await db.query(sql, p as never[])).rows };
      const places = { findOne: async () => ({ id: 1, name: 'Lycée Fictif' }) };
      const teams = { createQueryBuilder: () => ({ where: (_s: string, v: { teamId: number }) => ({ getCount: async () => (await db.query('SELECT 1 FROM volunteer_teams WHERE id=$1', [v.teamId])).rows.length }) }) };
      const svc = new PlacesService(places as never, {} as never, {} as never, teams as never, dataSource as never);
      const rows = async () => (await db.query('SELECT volunteer_team_id AS t FROM place_volunteer_teams WHERE place_id=1 ORDER BY 1')).rows;

      await svc.addTeam(1, 1);
      await svc.addTeam(1, 1); // idempotent : ni erreur ni doublon (clé primaire composée)
      expect(await rows()).toEqual([{ t: 1 }]);
      // Deux ajouts « concurrents » issus d'états différents : aucune équipe perdue (pas de remplacement d'ensemble).
      await Promise.all([svc.addTeam(1, 2), svc.addTeam(1, 3)]);
      expect(await rows()).toEqual([{ t: 1 }, { t: 2 }, { t: 3 }]);
      await svc.removeTeam(1, 2);
      await svc.removeTeam(1, 2); // idempotent
      expect(await rows()).toEqual([{ t: 1 }, { t: 3 }]);
      // Contraintes : équipe inexistante refusée par la FK même sans le contrôle du service.
      await expect(db.query('INSERT INTO place_volunteer_teams VALUES (1, 99)')).rejects.toThrow();
      // Supprimer l'équipe retire le lien (ON DELETE CASCADE), pas les autres.
      await db.exec('DELETE FROM volunteer_teams WHERE id=3');
      expect(await rows()).toEqual([{ t: 1 }]);
    } finally {
      await db.close();
    }
  });
});
