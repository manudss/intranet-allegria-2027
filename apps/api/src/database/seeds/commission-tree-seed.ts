import type { DataSource } from 'typeorm';
import { REFERENCE_MAILING_LISTS } from '../mailing-lists-reference.data';

/**
 * Arbre de commissions de recette pour la préprod servie.
 *
 * Les listes de diffusion s'accrochent aux nœuds de l'organigramme : sans commission ni
 * sous-commission, aucune liste de référence n'est créée et le noyau Mailman reste vide.
 * Ce seed pose les dix-neuf nœuds du référentiel (REFERENCE_MAILING_LISTS) avec leur
 * organization_kind et leur parent, puis deux membres fictifs par nœud, dont un
 * responsable, chacun avec un compte actif : une liste n'est prête que si ses membres et
 * son gestionnaire ont une adresse rattachée à un compte actif.
 *
 * Tout est idempotent : un second passage ne crée ni nœud, ni membre, ni adhésion en double.
 * Aucune donnée réelle, aucun droit d'administration, et aucun mot de passe n'est posé ici.
 */
type OrganizationKind = 'COPIL' | 'COMMISSION' | 'SUB_COMMISSION';

type Node = {
  code: string;
  name: string;
  kind: OrganizationKind;
  parent: string | null;
};

const NODES: readonly Node[] = [
  { code: 'ORG_COPIL', name: 'COPIL de recette', kind: 'COPIL', parent: null },
  { code: 'ORG_ANIMATION', name: 'Commission animation (recette)', kind: 'COMMISSION', parent: 'ORG_COPIL' },
  { code: 'ORG_ANIMATION_SPI', name: 'Commission animation spirituelle (recette)', kind: 'COMMISSION', parent: 'ORG_COPIL' },
  { code: 'ORG_COMMUNICATION', name: 'Commission communication (recette)', kind: 'COMMISSION', parent: 'ORG_COPIL' },
  { code: 'ORG_FINANCES', name: 'Commission finances (recette)', kind: 'COMMISSION', parent: 'ORG_COPIL' },
  { code: 'ORG_LIEN_EXTERNE', name: 'Commission lien externe (recette)', kind: 'COMMISSION', parent: 'ORG_COPIL' },
  { code: 'ORG_LOGISTIQUE', name: 'Commission logistique (recette)', kind: 'COMMISSION', parent: 'ORG_COPIL' },
  { code: 'ORG_MUSIQUE', name: 'Commission musique (recette)', kind: 'COMMISSION', parent: 'ORG_COPIL' },
  { code: 'ORG_COM_GRAPHISME', name: 'Sous-commission graphisme (recette)', kind: 'SUB_COMMISSION', parent: 'ORG_COMMUNICATION' },
  { code: 'ORG_COM_NUMERIQUE', name: 'Sous-commission numerique (recette)', kind: 'SUB_COMMISSION', parent: 'ORG_COMMUNICATION' },
  { code: 'ORG_COM_PRESSE', name: 'Sous-commission presse (recette)', kind: 'SUB_COMMISSION', parent: 'ORG_COMMUNICATION' },
  { code: 'ORG_FIN_COMPTABILITE', name: 'Sous-commission comptabilite (recette)', kind: 'SUB_COMMISSION', parent: 'ORG_FINANCES' },
  { code: 'ORG_LOG_INSCRIPTIONS', name: 'Sous-commission inscriptions (recette)', kind: 'SUB_COMMISSION', parent: 'ORG_LOGISTIQUE' },
  { code: 'ORG_LOG_LOGEMENT', name: 'Sous-commission hebergement (recette)', kind: 'SUB_COMMISSION', parent: 'ORG_LOGISTIQUE' },
  { code: 'ORG_LOG_MATERIEL', name: 'Sous-commission materiels (recette)', kind: 'SUB_COMMISSION', parent: 'ORG_LOGISTIQUE' },
  { code: 'ORG_LOG_REPAS', name: 'Sous-commission restauration (recette)', kind: 'SUB_COMMISSION', parent: 'ORG_LOGISTIQUE' },
  { code: 'ORG_LOG_SANTE', name: 'Sous-commission sante (recette)', kind: 'SUB_COMMISSION', parent: 'ORG_LOGISTIQUE' },
  { code: 'ORG_LOG_SECURITE', name: 'Sous-commission securite (recette)', kind: 'SUB_COMMISSION', parent: 'ORG_LOGISTIQUE' },
  { code: 'ORG_LOG_TRANSPORT', name: 'Sous-commission transport (recette)', kind: 'SUB_COMMISSION', parent: 'ORG_LOGISTIQUE' },
];

const MEMBERS = [
  { local: 'responsable', isGroupLeader: true },
  { local: 'membre', isGroupLeader: false },
] as const;

export type CommissionSeedReport = {
  nodesCreated: number;
  nodesUpdated: number;
  accountsCreated: number;
  volunteersCreated: number;
  membershipsCreated: number;
};

export function assertReferenceAlignment(): void {
  const referenceCodes = new Set(REFERENCE_MAILING_LISTS.map((list) => list.teamCode));
  const seeded = new Set(NODES.map((node) => node.code));
  const missing = [...referenceCodes].filter((code) => !seeded.has(code));
  if (missing.length) throw new Error(`Noeuds du referentiel absents du seed : ${missing.join(', ')}`);
}

function emailFor(code: string, local: string, domain: string): string {
  return `${local}.${code.toLowerCase().replace(/_/g, '-')}@${domain}`.toLowerCase();
}

function displayName(local: string, code: string): { firstName: string; lastName: string } {
  return { firstName: local === 'responsable' ? 'Responsable' : 'Membre', lastName: `Recette ${code}` };
}

export async function seedCommissionTree(
  dataSource: DataSource,
  domain: string,
): Promise<CommissionSeedReport> {
  assertReferenceAlignment();
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) throw new Error(`Domaine de recette invalide : ${domain}`);

  const report: CommissionSeedReport = {
    nodesCreated: 0,
    nodesUpdated: 0,
    accountsCreated: 0,
    volunteersCreated: 0,
    membershipsCreated: 0,
  };

  await dataSource.transaction(async (manager) => {
    const teamIdByCode = new Map<string, number>();
    for (const node of NODES) {
      const parentId = node.parent ? teamIdByCode.get(node.parent) ?? null : null;
      if (node.parent && parentId === null) throw new Error(`Parent absent pour ${node.code}`);
      const rows = (await manager.query(
        `INSERT INTO public.volunteer_teams (name, code, "isActive", organization_kind, parent_team_id)
         VALUES ($1, $2, true, $3, $4)
         ON CONFLICT (code) DO UPDATE
           SET organization_kind = EXCLUDED.organization_kind,
               parent_team_id = EXCLUDED.parent_team_id
         RETURNING id, (xmax = 0) AS created`,
        [node.name, node.code, node.kind, parentId],
      )) as { id: number; created: boolean }[];
      const row = rows[0];
      if (!row) throw new Error(`Noeud non ecrit : ${node.code}`);
      teamIdByCode.set(node.code, Number(row.id));
      if (row.created) report.nodesCreated += 1;
      else report.nodesUpdated += 1;
    }

    for (const node of NODES) {
      const teamId = teamIdByCode.get(node.code)!;
      for (const member of MEMBERS) {
        const email = emailFor(node.code, member.local, domain);
        const name = displayName(member.local, node.code);
        // La contrainte users_auth_identity_present exige une identite : ces comptes portent un
        // sujet de recette, qui ne correspond a aucun compte du fournisseur et ne permet donc
        // aucune connexion. Ils n'existent que pour attacher une adresse verifiee a un benevole.
        const subject = `recette:${node.code.toLowerCase()}:${member.local}`;
        const accounts = (await manager.query(
          `INSERT INTO public.users (email, "isActive", neon_auth_id) VALUES ($1, true, $2)
           ON CONFLICT (email) DO NOTHING
           RETURNING id`,
          [email, subject],
        )) as { id: number }[];
        let userId: number | null = accounts[0] ? Number(accounts[0].id) : null;
        if (userId !== null) report.accountsCreated += 1;
        else {
          const existing = (await manager.query('SELECT id FROM public.users WHERE email = $1', [email])) as { id: number }[];
          userId = Number(existing[0]?.id);
        }
        if (!userId) throw new Error(`Compte non resolu : ${email}`);

        const known = (await manager.query('SELECT id FROM public.volunteers WHERE user_id = $1', [userId])) as { id: number }[];
        let volunteerId: number | null = known[0] ? Number(known[0].id) : null;
        if (volunteerId === null) {
          const created = (await manager.query(
            `INSERT INTO public.volunteers (user_id, "firstName", "lastName", email, "isGroupLeader")
             VALUES ($1, $2, $3, $4, $5) RETURNING id`,
            [userId, name.firstName, name.lastName, email, member.isGroupLeader],
          )) as { id: number }[];
          volunteerId = Number(created[0]?.id);
          report.volunteersCreated += 1;
        }
        if (!volunteerId) throw new Error(`Benevole non ecrit : ${email}`);

        const membership = (await manager.query(
          `INSERT INTO public.volunteer_team_memberships (volunteer_id, volunteer_team_id, role)
           SELECT $1, $2, $3
            WHERE NOT EXISTS (
              SELECT 1 FROM public.volunteer_team_memberships
               WHERE volunteer_id = $1 AND volunteer_team_id = $2)
           RETURNING id`,
          [volunteerId, teamId, member.isGroupLeader ? 'responsable de recette' : 'membre de recette'],
        )) as { id: number }[];
        if (membership.length) report.membershipsCreated += 1;
      }
    }
  });

  return report;
}
