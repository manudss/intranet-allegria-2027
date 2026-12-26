import assert from 'node:assert/strict';
import test from 'node:test';
import { acceptJitsiOffer, prepareJitsiFrame } from '../jitsi/launch.mjs';
const intranetOrigin = 'https://intranet.fixture.test';
const jitsiOrigin = 'https://visio.fixture.test';
const room = 'alegria-' + 'a'.repeat(24);
const jwt = 'fictional.token.signature';

test('requests room on the intranet and hands it to the exact isolated Jitsi frame without putting a token in its URL', async () => {
  const frame = await prepareJitsiFrame({ intranetOrigin, jitsiOrigin, request: async (u, i) => {
    assert.equal(u.href, `${intranetOrigin}/api/sso/team/jitsi/rooms`);
    assert.equal(i.credentials, 'same-origin'); assert.equal(i.method, 'POST');
    return Response.json({ room, jwt, domain: 'visio.fixture.test' });
  } });
  assert.equal(frame.src, `${jitsiOrigin}/alegria-launcher/index.html`);
  const mount = {}, parent = {};
  class Meet { constructor(domain, options) { assert.equal(domain, 'visio.fixture.test'); assert.deepEqual(options, { roomName: room, jwt, parentNode: mount, width: '100%', height: '100%' }); } }
  frame.send({ postMessage(data, origin) {
    assert.equal(origin, jitsiOrigin);
    const cfg = { parent, intranetOrigin, domain: 'visio.fixture.test', mount, meet: Meet };
    assert.equal(acceptJitsiOffer({ data, source: {}, origin: intranetOrigin }, cfg), null);
    assert.equal(acceptJitsiOffer({ data, source: parent, origin: 'https://other.fixture.test' }, cfg), null);
    assert.ok(acceptJitsiOffer({ data, source: parent, origin: intranetOrigin }, cfg) instanceof Meet);
  } });
});

test('does not construct a frame when the issuer denies the request or returns another domain', async () => {
  await assert.rejects(prepareJitsiFrame({ intranetOrigin, jitsiOrigin, request: async () => new Response(null, { status: 403 }) }));
  await assert.rejects(prepareJitsiFrame({ intranetOrigin, jitsiOrigin, request: async () => Response.json({ room, jwt, domain: 'other.fixture.test' }) }));
});
