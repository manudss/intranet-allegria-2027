import { managedListAddress } from './mailing-list-plan';

export type MailingListMode = 'production' | 'development' | 'preproduction' | 'lab';
export const DEFAULT_MAILING_LAB_DOMAIN = 'lists.alegria.example';
export const ALEGRIA_STAGE_LIST_DOMAIN = 'test.liste.alegria2027.fr';
const dnsLabel = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const hostPattern = new RegExp(`^(?:${dnsLabel}\\.)+${dnsLabel}$`);
const staging = (mode: MailingListMode) => mode === 'development' || mode === 'preproduction';

/** Address namespace only. Reading this setting never provisions a domain or enables Mailman. */
export function mailingListDomain(mode: MailingListMode, configured?: string): string {
  if (!['production', 'development', 'preproduction', 'lab'].includes(mode)) {
    throw new Error('Explicit mailing list environment required');
  }
  const domain = (configured ?? (mode === 'lab' ? DEFAULT_MAILING_LAB_DOMAIN : '')).toLowerCase();
  if (
    !hostPattern.test(domain) ||
    domain.length > 253 ||
    !/[a-z]/.test(domain.split('.').at(-1) ?? '')
  ) {
    throw new Error('Invalid or missing mailing list domain');
  }
  const lab = domain.endsWith('.example');
  if (
    (mode === 'lab' && !lab) ||
    (staging(mode) && domain !== ALEGRIA_STAGE_LIST_DOMAIN) ||
    (mode === 'production' &&
      (lab ||
        /\.(?:test|invalid|localhost|local)$/.test(domain) ||
        [ALEGRIA_STAGE_LIST_DOMAIN, 'test.alegria2027.fr', 'mailpit.alegria2027.fr'].includes(
          domain,
        )))
  ) {
    throw new Error('Mailing list domain does not match the environment');
  }
  return domain;
}

/** A stable, distinct slot per installation prevents two preview databases using the same aliases. */
export function mailingListStagePrefix(mode: MailingListMode, instance?: string) {
  if (!staging(mode)) {
    if (instance !== undefined)
      throw new Error('Only development and preproduction have a stage instance');
    return null;
  }
  if (!instance || !/^[a-z0-9]{3,10}$/.test(instance))
    throw new Error('Invalid or missing stage instance');
  return `alegria-${mode === 'development' ? 'dev' : 'preprod'}-${instance}-`;
}

export function buildManagedListAddress(
  localPart: string,
  mode: MailingListMode,
  configured?: string,
  instance?: string,
): string {
  const prefix = mailingListStagePrefix(mode, instance);
  const domain = mailingListDomain(mode, configured);
  const base = managedListAddress(`${localPart}@${domain}`).split('@')[0];
  return managedListAddress(
    `${prefix ? `${prefix}${base.slice('alegria-'.length)}` : base}@${domain}`,
  );
}
