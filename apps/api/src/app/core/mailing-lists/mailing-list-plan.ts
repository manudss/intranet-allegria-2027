export type ListPolicy = 'team-discussion' | 'moderated-broadcast' | 'copil-broadcast';
export type DeliveryMode = 'regular' | 'plaintext_digests';
export type ListRole = 'member' | 'owner' | 'moderator';
export type Posting = 'hold' | 'defer' | '';

export interface VerifiedVolunteer {
  email: string;
  delivery: DeliveryMode;
}

/** Server-only projection. The source resolves active membership and verified addresses. */
export interface MailingListSpec {
  address: string;
  displayName: string;
  policy: ListPolicy;
  weeklyDigestEnabled: boolean;
  recipients: readonly VerifiedVolunteer[];
  managers: readonly string[];
}

export interface MailmanMembership {
  id: string;
  email: string;
  role: ListRole;
  delivery?: string;
  posting?: string;
}

export type RosterOperation =
  | { kind: 'remove'; id: string; role: ListRole }
  | { kind: 'add'; email: string; role: 'owner' | 'moderator' }
  | { kind: 'add'; email: string; role: 'member'; delivery: DeliveryMode; posting: Posting }
  | { kind: 'update'; id: string; delivery: DeliveryMode; posting: Posting };

interface Target {
  email: string;
  role: ListRole;
  delivery?: DeliveryMode;
  posting?: Posting;
}

export function mailingAddress(value: string): string {
  // Product limitation: plain ASCII mailbox only; fail rather than guess a mapping.
  if (
    value.length > 254 ||
    !/^[a-z\d.!#$%&'*+/=?^_`{|}~-]+@[a-z\d-]+(?:\.[a-z\d-]+)+$/i.test(value)
  ) {
    throw new Error('Invalid mailing address');
  }
  return value.toLowerCase();
}

export function managedListAddress(value: string): string {
  const address = mailingAddress(value);
  const [local] = address.split('@');
  if (!/^alegria-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(local) || local.length > 48) {
    throw new Error('Address outside the Alegria list namespace');
  }
  return address;
}

export function mailmanSettings(spec: MailingListSpec) {
  managedListAddress(spec.address);
  if (
    !spec.displayName.trim() ||
    spec.displayName.length > 100 ||
    /[\r\n]/.test(spec.displayName)
  ) {
    throw new Error('Invalid mailing list name');
  }
  if (!['team-discussion', 'moderated-broadcast', 'copil-broadcast'].includes(spec.policy)) {
    throw new Error('Invalid mailing list policy');
  }
  if (typeof spec.weeklyDigestEnabled !== 'boolean') throw new Error('Missing digest policy');
  const copil = spec.policy === 'copil-broadcast';
  return {
    display_name: spec.displayName,
    advertised: false,
    allow_list_posts: true,
    archive_policy: 'never',
    member_roster_visibility: 'moderators',
    subscription_policy: 'moderate',
    unsubscription_policy: 'moderate',
    // For a managed domain the MTA must route only the post and bounce addresses.
    include_rfc2369_headers: false,
    send_welcome_message: false,
    send_goodbye_message: false,
    admin_notify_mchanges: false,
    admin_immed_notify: false,
    digests_enabled: spec.weeklyDigestEnabled,
    digest_send_periodic: spec.weeklyDigestEnabled,
    digest_size_threshold: 0,
    default_member_action: spec.policy === 'team-discussion' ? 'defer' : copil ? 'reject' : 'hold',
    accept_these_nonmembers: [],
    hold_these_nonmembers: [],
    reject_these_nonmembers: [],
    discard_these_nonmembers: [],
    default_nonmember_action: 'discard',
    reply_goes_to_list: spec.policy === 'team-discussion' ? 'point_to_list' : 'no_munging',
  } as const;
}

const key = (role: ListRole, email: string) => `${role}:${email}`;

/** Idempotent difference for one explicitly managed list. Never deletes lists. */
export function planRoster(spec: MailingListSpec, current: readonly MailmanMembership[]) {
  mailmanSettings(spec);
  const managers = new Set(spec.managers.map(mailingAddress));
  const targets = new Map<string, Target>();
  for (const recipient of spec.recipients) {
    const email = mailingAddress(recipient.email);
    if (recipient.delivery !== 'regular' && recipient.delivery !== 'plaintext_digests') {
      throw new Error('Invalid delivery mode');
    }
    const delivery = spec.weeklyDigestEnabled ? recipient.delivery : 'regular';
    if (
      targets.has(key('member', email)) &&
      targets.get(key('member', email))?.delivery !== delivery
    ) {
      throw new Error('Conflicting delivery preferences');
    }
    targets.set(key('member', email), {
      email,
      role: 'member',
      delivery,
      posting: managers.has(email) || spec.policy === 'team-discussion' ? 'defer' : 'hold',
    });
  }
  // Managing the list alone never opts someone into delivery. Direct posting
  // requires an explicit, independently resolved regular membership.
  for (const email of managers) {
    if (!targets.has(key('member', email)))
      throw new Error('Manager missing from the explicitly resolved members');
    for (const role of ['owner', 'moderator'] as const) {
      targets.set(key(role, email), { email, role });
    }
  }
  // COPIL permissions must not broaden if the source snapshot is missing a manager.
  if (spec.policy === 'copil-broadcast') {
    for (const target of targets.values()) {
      if (target.role === 'member' && !managers.has(target.email)) target.posting = undefined;
    }
  }
  const remove: RosterOperation[] = [];
  const change: RosterOperation[] = [];
  const add: RosterOperation[] = [];
  const seen = new Set<string>();
  const ids = new Set<string>();
  for (const currentMember of current) {
    const currentKey = key(currentMember.role, mailingAddress(currentMember.email));
    if (
      seen.has(currentKey) ||
      ids.has(currentMember.id) ||
      !/^[a-f0-9]{32}$/i.test(currentMember.id)
    ) {
      throw new Error('Unexpected duplicate or invalid Mailman membership');
    }
    seen.add(currentKey);
    ids.add(currentMember.id);
    const target = targets.get(currentKey);
    if (!target) {
      remove.push({ kind: 'remove', id: currentMember.id, role: currentMember.role });
    } else if (
      target.role === 'member' &&
      target.delivery &&
      (target.delivery !== currentMember.delivery ||
        (target.posting ?? '') !== (currentMember.posting ?? ''))
    ) {
      change.push({
        kind: 'update',
        id: currentMember.id,
        delivery: target.delivery,
        posting: target.posting ?? '',
      });
    }
  }
  for (const [targetKey, t] of targets) {
    if (seen.has(targetKey)) continue;
    if (t.role === 'member') {
      if (!t.delivery) throw new Error('Missing delivery mode');
      add.push({
        kind: 'add',
        email: t.email,
        role: t.role,
        delivery: t.delivery,
        posting: t.posting ?? '',
      });
    } else {
      add.push({ kind: 'add', email: t.email, role: t.role });
    }
  }
  return [...remove, ...change, ...add];
}
