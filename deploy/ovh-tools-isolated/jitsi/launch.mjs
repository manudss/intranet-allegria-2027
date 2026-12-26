const roomId = /^alegria-[a-f0-9]{24}$/;
const token = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const trustedOrigin = (value) => {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.origin !== value || url.port) throw new Error('Invalid launcher origin');
  return url;
};

/** Called by a same-origin intranet page. The SDK runs in a distinct Jitsi origin, never in intranet JS. */
export async function prepareJitsiFrame({ intranetOrigin, jitsiOrigin, request = fetch }) {
  const app = trustedOrigin(intranetOrigin);
  const visio = trustedOrigin(jitsiOrigin);
  if (visio.origin === app.origin) throw new Error('Expected a separate meeting origin');
  const reply = await request(new URL('/api/sso/team/jitsi/rooms', app), { method: 'POST', credentials: 'same-origin', redirect: 'error', cache: 'no-store' });
  if (!reply.ok) throw new Error('Visio unavailable');
  const result = await reply.json();
  if (result.domain !== visio.hostname || !roomId.test(result.room ?? '') || !token.test(result.jwt ?? '') || result.jwt.length > 4096) {
    throw new Error('Unexpected meeting offer');
  }
  const src = new URL('/alegria-launcher/index.html', visio).href;
  return {
    src, allow: 'camera; microphone; fullscreen; display-capture', sandbox: 'allow-scripts allow-same-origin allow-forms allow-popups',
    send(targetWindow) {
      targetWindow.postMessage({ kind: 'alegria-jitsi', room: result.room, jwt: result.jwt }, visio.origin);
    },
  };
}

/** Mount after a click. Do not load the remote Jitsi SDK into the Alegria page. */
export async function mountJitsiRoom(container, config) {
  const offer = await prepareJitsiFrame(config);
  const frame = container.ownerDocument.createElement('iframe');
  frame.title = 'Salon Alegria';
  frame.allow = offer.allow;
  frame.setAttribute('sandbox', offer.sandbox);
  frame.referrerPolicy = 'no-referrer';
  frame.addEventListener('load', () => { if (frame.contentWindow) offer.send(frame.contentWindow); }, { once: true });
  frame.src = offer.src;
  container.replaceChildren(frame);
  return frame;
}

/** Isolated frame on the verified Jitsi origin. Pass the SDK constructor loaded on that origin. */
export function acceptJitsiOffer(event, { parent, intranetOrigin, domain, mount, meet }) {
  if (event.source !== parent || event.origin !== trustedOrigin(intranetOrigin).origin || event.data?.kind !== 'alegria-jitsi' ||
      !roomId.test(event.data.room ?? '') || !token.test(event.data.jwt ?? '') || event.data.jwt.length > 4096 || typeof meet !== 'function') return null;
  return new meet(domain, { roomName: event.data.room, jwt: event.data.jwt, parentNode: mount, width: '100%', height: '100%' });
}
