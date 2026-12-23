import assert from 'node:assert/strict';
import test from 'node:test';
import { selectTemplate } from './refresh-neon-preview-template.mjs';

test('matches only the pinned disposable baseline, not persistent preprod or production', () => {
  const branches = [{ name: 'production', id: 'br-prod', default: true }, { name: 'preview/main', id: 'br-preprod' }, { name: 'preview/template', id: 'br-fixtures' }];
  assert.equal(selectTemplate(branches, 'br-fixtures'), branches[2]);
  for (const id of ['br-prod', 'br-preprod', 'unknown', '']) assert.throws(() => selectTemplate(branches, id));
  assert.throws(() => selectTemplate(branches.slice(0, 2), 'br-fixtures'));
  assert.throws(() => selectTemplate([{ ...branches[2], expires_at: '2026-01-01T00:00:00Z' }], 'br-fixtures'));
});
