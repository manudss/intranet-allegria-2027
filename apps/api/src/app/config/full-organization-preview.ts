const FULL_PREVIEW_NAME = /^al-pr[1-9][0-9]{0,5}-full-[1-9][0-9]{0,19}-[1-9][0-9]{0,5}$/;
const MANAGED_PREVIEW_NAME = /^al-pr[1-9][0-9]{0,5}-api-[1-9][0-9]{0,18}$/;
const MAIL_SETTING =
  /^(?:(?:FAMILY_)?(?:SMTP|RESEND|MAIL_PROVIDER|MAIL_FROM)(?:_|$)|(?:ALEGRIA_)?(?:MAILMAN|MAIL_REHEARSAL|REHEARSAL|MAILING_REHEARSAL)(?:_|$)|MAIL_ALLOWED_RECIPIENTS$)/;

/** A full Render fixture runs just the application. The interactive Mailman lab is elsewhere. */
export function checkFullOrganizationPreview(env: Record<string, string | undefined>): void {
  const name = env.RENDER_SERVICE_NAME ?? '';
  const host = env.RENDER_EXTERNAL_HOSTNAME ?? '';
  const namespace = name.startsWith('al-pr') && name.includes('-full-');
  if (!namespace && env.ALEGRIA_FULL_ORGANIZATION_PREVIEW !== 'true') return;
  const managed = MANAGED_PREVIEW_NAME.test(name);
  if (
    env.ALEGRIA_FULL_ORGANIZATION_PREVIEW !== 'true' ||
    env.PREVIEW_DEPLOYMENT !== 'true' ||
    (!FULL_PREVIEW_NAME.test(name) && !managed) ||
    host !== `${name}.onrender.com` ||
    (managed && env.NEON_AUTH_APP_ORIGIN !== `https://${host}`)
  ) {
    throw new Error(
      'Full organization fixture requires its exact Render hostname and preview flags.',
    );
  }
  if (Object.entries(env).some(([key, value]) => MAIL_SETTING.test(key) && value?.trim())) {
    throw new Error(
      'Full organization fixture must not have mail transports, recipients or a Mailman lab.',
    );
  }
}
