import type { CanMatchFn } from '@angular/router';
import { apiUrl, getOrganizationPreviewOrigin } from '../../core/runtime-config';

const FULL_PREVIEW_ORIGIN =
  /^https:\/\/al-pr[1-9][0-9]{0,5}-(?:full-[1-9][0-9]{0,19}-[1-9][0-9]{0,5}|api-[1-9][0-9]{0,18})\.onrender\.com$/;

/** An exact build-time same-origin opt-in, or the existing paired Render preview sites. */
export function isOrganizationPreview(
  webOrigin: string,
  apiHealthUrl: string,
  fixtureOrigin = '',
): boolean {
  if (fixtureOrigin) {
    return (
      FULL_PREVIEW_ORIGIN.test(fixtureOrigin) &&
      webOrigin === fixtureOrigin &&
      apiHealthUrl === '/api/health'
    );
  }
  const web = /^https:\/\/al-pr([1-9][0-9]*)-web\.onrender\.com$/.exec(webOrigin);
  return !!web && apiHealthUrl === `https://al-pr${web[1]}-api.onrender.com/api/health`;
}

export const volunteerOrganizationPreviewGuard: CanMatchFn = () =>
  isOrganizationPreview(
    window.location.origin,
    apiUrl('/api/health'),
    getOrganizationPreviewOrigin(),
  );
