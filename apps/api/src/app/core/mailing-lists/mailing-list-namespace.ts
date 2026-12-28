import {
  buildManagedListAddress,
  mailingListDomain,
  mailingListStagePrefix,
  type MailingListMode,
} from './mailing-list-domain';

export const MAILING_LIST_MODES: readonly MailingListMode[] = [
  'production',
  'development',
  'preproduction',
  'lab',
];

export type ListNamespace =
  | { ready: true; mode: MailingListMode; domain: string; instance: string | null; error: null }
  | { ready: false; mode: MailingListMode | null; domain: null; instance: null; error: string };

/**
 * Espace d'adresses des listes, résolu à chaque lecture et jamais mis en cache :
 * un environnement mal configuré doit s'afficher comme tel, pas provoquer une erreur 500.
 */
export function resolveListNamespace(
  env: Record<string, string | undefined> = process.env,
): ListNamespace {
  const declared = env.ALEGRIA_MAILMAN_MODE?.trim();
  const mode = (declared || (env.NODE_ENV === 'production' ? 'production' : 'lab')) as MailingListMode;
  if (!MAILING_LIST_MODES.includes(mode)) {
    return { ready: false, mode: null, domain: null, instance: null, error: 'mode-inconnu' };
  }
  try {
    const domain = mailingListDomain(mode, env.ALEGRIA_MAILMAN_LIST_DOMAIN);
    const instance = env.ALEGRIA_MAILMAN_STAGE_INSTANCE?.trim() || undefined;
    const prefix = mailingListStagePrefix(mode, instance);
    return { ready: true, mode, domain, instance: prefix ? (instance ?? null) : null, error: null };
  } catch {
    return { ready: false, mode, domain: null, instance: null, error: 'domaine-non-configure' };
  }
}

/** Adresse complète d'une liste, préfixée en recette pour ne jamais croiser deux installations. */
export function listAddress(
  localPart: string,
  namespace: Extract<ListNamespace, { ready: true }>,
): string {
  return buildManagedListAddress(
    localPart,
    namespace.mode,
    namespace.domain,
    namespace.instance ?? undefined,
  );
}
