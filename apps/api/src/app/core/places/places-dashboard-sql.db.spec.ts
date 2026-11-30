import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';

/** Même expression SQL que la synthèse des lieux du jour J : lien lieu seulement si le groupe est sans ambiguïté. */
const PLACE = `CASE WHEN COUNT(*) = COUNT(CASE WHEN s.location IS NOT NULL THEN s.place_id ELSE m.place_id END)
  AND MIN(CASE WHEN s.location IS NOT NULL THEN s.place_id ELSE m.place_id END) = MAX(CASE WHEN s.location IS NOT NULL THEN s.place_id ELSE m.place_id END)
  THEN MIN(CASE WHEN s.location IS NOT NULL THEN s.place_id ELSE m.place_id END) END`;

describe('jour J : lien lieu non ambigu', () => {
  it('NULL si deux lieux partagent le libellé ou si rattachés et non rattachés sont mêlés', async () => {
    const db = new PGlite();
    await db.exec(`CREATE TABLE m(id int, location text, place_id int); CREATE TABLE s(id int, mission_id int, location text, place_id int);
      INSERT INTO m VALUES (1,NULL,NULL);
      INSERT INTO s VALUES (1,1,'Gym',1),(2,1,'Gym',1),   -- A: même lieu
                           (3,1,'Cour',1),(4,1,'Cour',2), -- B: deux lieux, même libellé
                           (5,1,'Hall',3),(6,1,'Hall',NULL); -- C: mêlé rattaché/non rattaché`);
    const r = await db.query<{ loc: string; pid: number | null }>(
      `SELECT COALESCE(s.location, m.location) AS loc, ${PLACE} AS pid FROM s JOIN m ON m.id = s.mission_id GROUP BY COALESCE(s.location, m.location) ORDER BY 1`,
    );
    expect(Object.fromEntries(r.rows.map((x) => [x.loc, x.pid]))).toEqual({ Cour: null, Gym: 1, Hall: null });
  });
});
