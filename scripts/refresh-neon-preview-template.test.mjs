import assert from 'node:assert/strict';
import test from 'node:test';
import { selectTemplate, verifiedTemplateConnection } from './refresh-neon-preview-template.mjs';

test('matches only the pinned disposable baseline, not persistent preprod or production', () => {
  const branches = [{ name: 'production', id: 'br-prod', default: true }, { name: 'preview/main', id: 'br-preprod' }, { name: 'preview/template', id: 'br-fixtures' }];
  assert.equal(selectTemplate(branches, 'br-fixtures'), branches[2]);
  for (const id of ['br-prod', 'br-preprod', 'unknown', '']) assert.throws(() => selectTemplate(branches, id));
  assert.throws(() => selectTemplate(branches.slice(0, 2), 'br-fixtures'));
  assert.throws(() => selectTemplate([{ ...branches[2], expires_at: '2026-01-01T00:00:00Z' }], 'br-fixtures'));
});


test('accepts a direct cluster alias only for the verified template compute', () => {
  const target = { id: 'ep-template-abc123', host: 'ep-template-abc123.eu-central-1.aws.neon.tech' };
  const direct = 'postgresql://neondb_owner:fixture@ep-template-abc123.c-6.eu-central-1.aws.neon.tech/neondb';
  assert.equal(verifiedTemplateConnection(direct, target).href, `${direct}?sslmode=verify-full`);
  assert.equal(verifiedTemplateConnection(direct, { id: target.id }).hostname, new URL(direct).hostname);
  for (const invalid of [
    direct.replace('abc123', 'other'),
    direct.replace('abc123.', 'abc123-pooler.'),
    direct.replace('.neon.tech/', '.neon.tech.invalid/'),
    direct.replace('/neondb', '/another'),
    direct.replace('neondb_owner', 'another_owner'),
    direct.replace(':fixture@', '@'),
    direct.replace('.tech/', '.tech:1234/'),
    direct.replace('postgresql:', 'https:'),
  ]) assert.throws(() => verifiedTemplateConnection(invalid, target));
  assert.throws(() => verifiedTemplateConnection(direct, { ...target, host: 'ep-production.aws.neon.tech' }));
});
