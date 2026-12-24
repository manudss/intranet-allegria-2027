#!/usr/bin/env node
import { Client } from 'pg';
import { assertDisposableSeed, toolsSeedTarget } from '../apps/api/src/database/seeds/neon-demo-identities';

async function main() {
  const env = process.env;
  const action = process.argv[2] ?? 'seed';
  if (!['seed', 'revoke'].includes(action)) throw new Error('Unsupported fixture operation.');
  if (env.NEON_AUTH_SEED_TARGET !== toolsSeedTarget || env.NEON_AUTH_DEMO_EMAIL_DOMAIN !== 'test.alegria2027.fr') {
    throw new Error('Only the dedicated fictional suite target may seed tool entitlements.');
  }
  assertDisposableSeed(env);
  const client = new Client({ connectionString: env.DATABASE_URL_DIRECT, ssl: { rejectUnauthorized: true } });
  await client.connect();
  try {
    await client.query('BEGIN');
    const attestation = await client.query('SELECT current_database() AS db, purpose FROM preview_neon_seed_safety');
    if (attestation.rowCount !== 1 || attestation.rows[0].db !== 'allegria_tools_auth_preview' ||
        attestation.rows[0].purpose !== 'fictional-tools-preview') throw new Error('Missing suite database proof.');
    const fixtures = ['admin@test.alegria2027.fr', 'sante@test.alegria2027.fr'];
    const accounts = await client.query(`SELECT u.id, u.email FROM users u JOIN preview_neon_seed_identities i ON
      u.email=i.email AND u.neon_auth_id=i.neon_auth_id WHERE u.email=ANY($1) AND u."isActive"=true`, [fixtures]);
    if (accounts.rowCount !== 2 || accounts.rows[0].id === accounts.rows[1].id) throw new Error('Expected a mapped allow and deny fixture.');
    const allowed = accounts.rows.find(row => row.email === fixtures[0]);
    if (!allowed) throw new Error('Missing allowed fixture.');
    const tools = ['nextcloud', 'jitsi', 'mailpit'];
    const table = await client.query('SELECT user_id, tool FROM team_tool_access FOR UPDATE');
    if (action === 'seed') {
      if (table.rowCount !== 0) throw new Error('Refusing to overwrite existing tool rights.');
      const grant = await client.query(`INSERT INTO team_tool_access (user_id,tool)
        SELECT $1, tool FROM unnest($2::text[]) AS r(tool)`, [allowed.id, tools]);
      if (grant.rowCount !== 3) throw new Error('Incomplete fixture rights.');
    } else {
      if (table.rowCount !== 3 || table.rows.some(row => row.user_id !== allowed.id || !tools.includes(row.tool)) ||
          new Set(table.rows.map(row => row.tool)).size !== 3) throw new Error('Refusing to revoke rights outside the exact fixture.');
      const deletion = await client.query('DELETE FROM team_tool_access WHERE user_id=$1 AND tool=ANY($2)', [allowed.id, tools]);
      if (deletion.rowCount !== 3) throw new Error('Incomplete fixture revocation.');
    }
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { await client.end(); }
}

main().catch(() => { console.error('No verified fixture rights committed; inspect the isolated target.'); process.exitCode = 1; });
