import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const parentKinds = {
  COPIL: [],
  COMMISSION: ['COPIL'],
  SUB_COMMISSION: ['COMMISSION'],
  TEAM: ['COMMISSION', 'SUB_COMMISSION'],
};
const comparable = (name) =>
  name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
const validCode = (code) => typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,79}$/.test(code);

export function validateOrganization(input) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 500) {
    throw new Error('Le manifeste doit contenir de 1 à 500 nœuds');
  }
  const nodes = new Map();
  for (const entry of input) {
    if (
      !entry ||
      Object.keys(entry).sort().join(',') !== 'code,kind,name,parentCode' ||
      !validCode(entry.code) ||
      typeof entry.kind !== 'string' ||
      !Object.hasOwn(parentKinds, entry.kind) ||
      typeof entry.name !== 'string' ||
      !entry.name.trim() ||
      entry.name !== entry.name.trim() ||
      Array.from(entry.name).length > 150 ||
      /[\p{Cc}\p{Cf}]/u.test(entry.name) ||
      (entry.kind === 'COPIL' ? entry.parentCode !== null : !validCode(entry.parentCode))
    ) {
      throw new Error('Nœud invalide: code, name, kind, parentCode uniquement');
    }
    if (nodes.has(entry.code)) throw new Error(`Code dupliqué: ${entry.code}`);
    nodes.set(entry.code, {
      code: entry.code,
      name: entry.name,
      kind: entry.kind,
      parentCode: entry.parentCode,
    });
  }
  if ([...nodes.values()].filter(({ kind }) => kind === 'COPIL').length !== 1) {
    throw new Error('Un seul COPIL est requis');
  }
  const names = new Map();
  for (const node of nodes.values()) {
    const key = `${node.parentCode ?? ''}:${comparable(node.name)}`;
    if (names.has(key))
      throw new Error(`Libellés équivalents sous le même parent: ${names.get(key)}, ${node.code}`);
    names.set(key, node.code);
    if (node.kind === 'COPIL') continue;
    const parent = nodes.get(node.parentCode);
    if (!parent || !parentKinds[node.kind].includes(parent.kind)) {
      throw new Error(`Parent incompatible pour ${node.code}`);
    }
  }
  // Une liste de types strictement ordonnée permet d'insérer les parents avant les enfants.
  const rank = Object.keys(parentKinds);
  return [...nodes.values()].sort(
    (a, b) => rank.indexOf(a.kind) - rank.indexOf(b.kind) || a.code.localeCompare(b.code, 'en'),
  );
}

export function planOrganization(nodes, rows) {
  const byCode = new Map(rows.map((row) => [row.code, row]));
  const byId = new Map(rows.map((row) => [row.id, row]));
  return nodes.map((node) => {
    const row = byCode.get(node.code);
    const duplicate = rows.find((candidate) => {
      if (candidate.code === node.code) return false;
      if (node.kind === 'COPIL' && candidate.organization_kind === 'COPIL') return true;
      if (comparable(candidate.name) !== comparable(node.name)) return false;
      if (!candidate.organization_kind) return true;
      return (byId.get(candidate.parent_team_id)?.code ?? null) === node.parentCode;
    });
    if (duplicate)
      throw new Error(
        `Équipe existante à rapprocher manuellement: ${node.code} / #${duplicate.id}`,
      );
    if (!row) return { ...node, action: 'create' };
    const parentCode = byId.get(row.parent_team_id)?.code ?? null;
    if (
      row.name !== node.name ||
      row.organization_kind !== node.kind ||
      parentCode !== node.parentCode ||
      row.isActive !== true
    ) {
      throw new Error(
        `Équipe existante différente: ${node.code} / #${row.id}. Aucun écrasement automatique.`,
      );
    }
    return { ...node, action: 'keep', id: row.id };
  });
}

export async function importOrganization(db, input, { target, reviewedFingerprint } = {}) {
  const nodes = validateOrganization(input);
  await db.query(reviewedFingerprint ? 'BEGIN' : 'BEGIN READ ONLY');
  try {
    if (reviewedFingerprint) {
      await db.query("SET LOCAL lock_timeout = '3s'");
      await db.query('LOCK TABLE public.volunteer_teams IN SHARE ROW EXCLUSIVE MODE');
    }
    const { rows } =
      await db.query(`SELECT id, code, name, "isActive", organization_kind, parent_team_id
      FROM public.volunteer_teams ORDER BY id`);
    const plan = planOrganization(nodes, rows);
    const fingerprint = createHash('sha256').update(JSON.stringify({ target, plan })).digest('hex');
    if (reviewedFingerprint && reviewedFingerprint !== fingerprint) {
      throw new Error('Plan différent de la simulation validée. Aucune écriture.');
    }
    if (reviewedFingerprint) {
      const byCode = new Map(rows.map(({ code, id }) => [code, id]));
      for (const node of plan.filter(({ action }) => action === 'create')) {
        const {
          rows: [row],
        } = await db.query(
          `INSERT INTO public.volunteer_teams
          (code, name, organization_kind, parent_team_id) VALUES ($1, $2, $3, $4) RETURNING id`,
          [
            node.code,
            node.name,
            node.kind,
            node.parentCode === null ? null : byCode.get(node.parentCode),
          ],
        );
        byCode.set(node.code, row.id);
      }
    }
    await db.query(reviewedFingerprint ? 'COMMIT' : 'ROLLBACK');
    return {
      target,
      fingerprint,
      applied: Boolean(reviewedFingerprint),
      create: plan.filter(({ action }) => action === 'create').length,
      plan,
    };
  } catch (err) {
    await db.query('ROLLBACK');
    throw err;
  }
}

async function privateFile(path) {
  const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await fd.stat();
    if (
      !info.isFile() ||
      (info.mode & 0o777) !== 0o600 ||
      info.uid !== process.getuid() ||
      info.size > 256 * 1024
    ) {
      throw new Error('Fichier privé requis (0600, même utilisateur, 256 Kio maximum)');
    }
    return await fd.readFile('utf8');
  } finally {
    await fd.close();
  }
}

export async function checkNeonTarget(db, connectionString, expected) {
  const uri = new URL(connectionString);
  if (
    !/^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech$/.test(expected.host ?? '') ||
    expected.host.includes('-pooler.') ||
    !/^br-[a-z0-9-]+$/.test(expected.branch ?? '') ||
    !/^[a-z_][a-z0-9_]{0,62}$/.test(expected.database ?? '') ||
    !['postgresql:', 'postgres:'].includes(uri.protocol) ||
    uri.hostname !== expected.host ||
    (uri.port && uri.port !== '5432') ||
    uri.pathname !== `/${expected.database}` ||
    uri.search !== '?sslmode=verify-full' ||
    uri.hash ||
    !uri.username ||
    !uri.password
  ) {
    throw new Error('La connexion ne correspond pas à la cible Neon attendue');
  }
  // Vérifier à la fois le socket client (TLS jusqu'au proxy) et l'identité déclarée par la branche.
  await db.connect();
  const {
    rows: [row],
  } = await db.query(`SELECT current_database() AS database,
    current_setting('neon.endpoint_id', true) AS endpoint,
    current_setting('neon.branch_id', true) AS branch`);
  if (
    !db.connection.stream.encrypted ||
    !db.connection.stream.authorized ||
    row.database !== expected.database ||
    row.endpoint !== expected.host.split('.')[0] ||
    row.branch !== expected.branch
  ) {
    throw new Error('Identité de la base ou TLS non vérifié');
  }
}

async function cli([mode, manifest, reviewedFingerprint, ...rest], env = process.env) {
  if (
    !manifest ||
    rest.length ||
    (mode === '--plan'
      ? reviewedFingerprint !== undefined
      : mode !== '--apply' || !/^[a-f0-9]{64}$/.test(reviewedFingerprint ?? ''))
  ) {
    throw new Error(
      'Usage : node scripts/import-volunteer-organization.mjs --plan|--apply fichier.json [empreinte]',
    );
  }
  const { Client } = await import('pg');
  const content = JSON.parse(await privateFile(manifest));
  const connectionString = (await privateFile(env.ALEGRIA_ORG_DATABASE_URL_FILE)).trim();
  const target = {
    host: env.ALEGRIA_ORG_EXPECTED_HOST,
    database: env.ALEGRIA_ORG_EXPECTED_DATABASE,
    branch: env.ALEGRIA_ORG_EXPECTED_BRANCH,
  };
  const db = new Client({
    connectionString,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 10_000,
  });
  try {
    await checkNeonTarget(db, connectionString, target);
    console.log(
      JSON.stringify(
        await importOrganization(db, content, { target, reviewedFingerprint }),
        null,
        2,
      ),
    );
  } finally {
    await db.end();
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  cli(process.argv.slice(2)).catch((error) => {
    // Les erreurs de pilote et de parsing peuvent contenir une URL ou un extrait du manifeste.
    const message = error?.message ?? '';
    const safe =
      /^(Usage :|Le manifeste doit|Nœud invalide:|Code dupliqué:|Un seul COPIL|Libellés équivalents|Parent incompatible|Fichier privé requis|La connexion ne correspond|Identité de la base|Équipe existante|Plan différent)/.test(
        message,
      );
    console.error(
      safe ? message : 'Import interrompu. Vérifier le manifeste privé, la cible et le schéma.',
    );
    process.exitCode = 1;
  });
}
