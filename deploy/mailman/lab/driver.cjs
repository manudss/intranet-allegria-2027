// Test data only. Invoked by verify.py with loopback and a temporary Mailman.
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { MailmanCore } = require(join(process.argv[2], 'mailman-core.js'));
const [action, port, username, password] = process.argv.slice(3);
const core = new MailmanCore({
  endpoint: `http://127.0.0.1:${port}/3.1/`,
  username,
  password,
  listDomain: 'lists.alegria.example',
});
const spec = {
  address: 'alegria-fixture@lists.alegria.example',
  displayName: 'Fixture Alegria',
  policy: 'moderated-broadcast',
  weeklyDigestEnabled: true,
  recipients: [
    { email: 'owner@volunteer.example', delivery: 'regular' },
    { email: 'digest@volunteer.example', delivery: 'plaintext_digests' },
    { email: 'reader@volunteer.example', delivery: 'regular' },
  ],
  managers: ['owner@volunteer.example'],
};
const empty = { create: false, added: 0, removed: 0, updated: 0 };

(async () => {
  if (action === 'init') {
    assert.deepEqual(await core.preview(spec), { ...empty, create: true, added: 5 });
    await core.reconcileIsolated(spec);
    assert.deepEqual(await core.preview(spec), empty);
  } else if (action === 'remove') {
    const revised = { ...spec, recipients: spec.recipients.slice(0, 2) };
    assert.deepEqual(await core.preview(revised), { ...empty, removed: 1 });
    await core.reconcileIsolated(revised);
    assert.deepEqual(await core.preview(revised), empty);
  } else {
    throw new Error('Unknown lab action');
  }
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
