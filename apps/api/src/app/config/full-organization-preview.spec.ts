import { describe, expect, it } from 'vitest';
import { checkFullOrganizationPreview } from './full-organization-preview';

const fixture = {
  ALEGRIA_FULL_ORGANIZATION_PREVIEW: 'true',
  PREVIEW_DEPLOYMENT: 'true',
  RENDER_SERVICE_NAME: 'al-pr97-full-123456-1',
  RENDER_EXTERNAL_HOSTNAME: 'al-pr97-full-123456-1.onrender.com',
};

describe('Full organization fixture boundary', () => {
  it('does not change existing environments, and accepts only an exact isolated fixture', () => {
    expect(() => checkFullOrganizationPreview({ FAMILY_SMTP_HOST: 'smtp.example' })).not.toThrow();
    expect(() => checkFullOrganizationPreview(fixture)).not.toThrow();
    expect(() =>
      checkFullOrganizationPreview({ ...fixture, PREVIEW_DEPLOYMENT: undefined }),
    ).toThrow(/exact Render hostname/);
    expect(() =>
      checkFullOrganizationPreview({ ...fixture, ALEGRIA_FULL_ORGANIZATION_PREVIEW: undefined }),
    ).toThrow(/exact Render hostname/);
    expect(() =>
      checkFullOrganizationPreview({
        ...fixture,
        RENDER_EXTERNAL_HOSTNAME: 'al-pr97-full-123456-2.onrender.com',
      }),
    ).toThrow(/exact Render hostname/);
  });
  it('fails closed when any current mail transport, delivery allowlist or lab is configured', () => {
    for (const key of [
      'FAMILY_SMTP_HOST',
      'FAMILY_MAIL_PROVIDER',
      'FAMILY_RESEND_API_KEY',
      'SMTP_URL',
      'RESEND_API_KEY',
      'MAIL_ALLOWED_RECIPIENTS',
      'ALEGRIA_REHEARSAL_HOST',
      'ALEGRIA_MAILMAN_PROVIDER',
      'MAILING_REHEARSAL_ENABLED',
    ]) {
      expect(() =>
        checkFullOrganizationPreview({ ...fixture, [key]: 'fixture-not-a-secret' }),
      ).toThrow(/must not have mail/);
    }
  });
});
