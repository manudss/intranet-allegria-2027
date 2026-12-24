import type { CanMatchFn } from '@angular/router';
import { apiUrl } from '../../core/runtime-config';

/** Only the exact paired standard Render PR sites, never prod, localhost or another PR. */
export function isOrganizationPreview(webOrigin: string, apiHealthUrl: string): boolean {
  const web = /^https:\/\/al-pr([1-9][0-9]*)-web\.onrender\.com$/.exec(webOrigin);
  return !!web && apiHealthUrl === `https://al-pr${web[1]}-api.onrender.com/api/health`;
}

export const volunteerOrganizationPreviewGuard: CanMatchFn = () =>
  isOrganizationPreview(window.location.origin, apiUrl('/api/health'));
