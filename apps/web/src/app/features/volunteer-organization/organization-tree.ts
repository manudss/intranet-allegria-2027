import type { VolunteerOrganizationEntry, VolunteerOrganizationList } from '../../models/models';

const rank: Record<VolunteerOrganizationEntry['organizationKind'], number> = {
  COPIL: 0,
  COMMISSION: 1,
  SUB_COMMISSION: 2,
  TEAM: 3,
};

/** Build from the authorized response only. Never reconstruct omitted parents. */
export function organizationTree(entries: readonly VolunteerOrganizationEntry[]) {
  const byId = new Map<number, VolunteerOrganizationEntry>();
  for (const entry of entries) {
    if (!Number.isSafeInteger(entry.id) || entry.id <= 0 || byId.has(entry.id)) {
      throw new Error('Organigramme invalide');
    }
    byId.set(entry.id, entry);
  }
  const valid = new Map<number, VolunteerOrganizationEntry>();
  const children = new Map<number, VolunteerOrganizationEntry[]>();
  const roots = entries.filter(
    (item) => item.organizationKind === 'COPIL' && item.parentTeamId === null,
  );
  if (roots.length > 1) throw new Error('Plusieurs COPIL dans le même organigramme');
  const root = roots[0] ?? null;
  if (root) valid.set(root.id, root);
  // An omitted ancestor is a visibility boundary; its branch is not shown at the root.
  for (const entry of [...entries].sort(
    (a, b) => rank[a.organizationKind] - rank[b.organizationKind],
  )) {
    if (entry.parentTeamId === null) continue;
    const parent = valid.get(entry.parentTeamId);
    const expectedParent =
      entry.organizationKind === 'TEAM'
        ? parent?.organizationKind === 'COMMISSION' || parent?.organizationKind === 'SUB_COMMISSION'
        : parent && rank[entry.organizationKind] === rank[parent.organizationKind] + 1;
    if (!parent || !expectedParent) continue;
    valid.set(entry.id, entry);
    const branch = children.get(parent.id) ?? [];
    branch.push(entry);
    children.set(parent.id, branch);
  }
  return { root, valid, children };
}

export function organizationPath(
  entry: VolunteerOrganizationEntry,
  valid: ReadonlyMap<number, VolunteerOrganizationEntry>,
) {
  const path = [entry];
  let parent = entry.parentTeamId === null ? undefined : valid.get(entry.parentTeamId);
  while (parent && path.length < 4) {
    path.unshift(parent);
    parent = parent.parentTeamId === null ? undefined : valid.get(parent.parentTeamId);
  }
  return path;
}

export function searchKey(value: string) {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('fr')
    .trim();
}

export function visibleListAddress(list: VolunteerOrganizationList) {
  if (list.state !== 'active') return null;
  const addr = list.postingAddress;
  // An explicitly activated group alias, never a person or an arbitrary URL.
  return /^alegria-[a-z0-9]+(?:-[a-z0-9]+)*@[a-z\d-]+(?:\.[a-z\d-]+)+$/i.test(addr) ? addr : null;
}
