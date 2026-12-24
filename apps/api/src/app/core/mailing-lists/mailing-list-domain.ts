import { managedListAddress } from './mailing-list-plan';

export const DEFAULT_MAILING_LAB_DOMAIN = 'lists.alegria.example';
const dnsLabel = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const hostPattern = new RegExp(`^(?:${dnsLabel}\\.)+${dnsLabel}$`);

/** Address namespace only. Reading this setting never provisions a domain or enables Mailman. */
export function mailingListDomain(mode: 'production' | 'lab', configured?: string): string {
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
    (mode === 'production' &&
      (lab ||
        /\.(?:test|invalid|localhost|local)$/.test(domain) ||
        ['test.alegria2027.fr', 'mailpit.alegria2027.fr'].includes(domain)))
  ) {
    throw new Error('Mailing list domain does not match the environment');
  }
  return domain;
}

export function buildManagedListAddress(
  localPart: string,
  mode: 'production' | 'lab',
  configured?: string,
): string {
  return managedListAddress(`${localPart}@${mailingListDomain(mode, configured)}`);
}
