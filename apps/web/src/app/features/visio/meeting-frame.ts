const roomId = /^alegria-[a-f0-9]{24}$/;
const jwt = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

export async function openMeetingFrame(container: HTMLElement, intranet: string, jitsi: string, request = fetch, invitation?: string): Promise<string | null> {
  const source = new URL(intranet), target = new URL(jitsi);
  if (source.protocol !== 'https:' || source.origin !== intranet || target.origin !== jitsi || target.protocol !== 'https:' ||
      target.port || target.origin === source.origin) throw new Error('Visio non configurée');
  const response = await request(new URL(invitation ? '/api/sso/team/jitsi/join' : '/api/sso/team/jitsi/rooms', source), {
    method: 'POST', credentials: 'same-origin', redirect: 'error', cache: 'no-store',
    ...(invitation ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ invitation }) } : {}),
  });
  if (response.status === 401 || response.status === 403) throw new Error('Ce compte n’a pas accès à la visio.');
  if (!response.ok) throw new Error('La visio est momentanément indisponible.');
  const offer: { room?: unknown; domain?: unknown; jwt?: unknown; invitation?: unknown } = await response.json();
  if (offer.domain !== target.hostname || typeof offer.room !== 'string' || !roomId.test(offer.room) ||
      typeof offer.jwt !== 'string' || offer.jwt.length > 4096 || !jwt.test(offer.jwt)) throw new Error('Réponse visio invalide.');
  const frame = container.ownerDocument.createElement('iframe');
  frame.title = 'Salon Alegria';
  frame.allow = 'camera; microphone; fullscreen; display-capture';
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups');
  frame.referrerPolicy = 'no-referrer';
  frame.style.width = '100%';
  frame.style.height = '65vh';
  frame.style.border = '0';
  const message = { kind: 'alegria-jitsi', room: offer.room, jwt: offer.jwt };
  frame.addEventListener('load', () => frame.contentWindow?.postMessage(message, target.origin), { once: true });
  frame.src = new URL('/alegria-launcher/index.html', target).href;
  container.replaceChildren(frame);
  return typeof offer.invitation === 'string' && /^[A-Za-z0-9_.-]{1,128}$/.test(offer.invitation) ? offer.invitation : null;
}
