import { describe, expect, it, vi } from 'vitest';
import { openMeetingFrame } from './meeting-frame';

const intranet = 'https://intranet.fixture.test';
const visio = 'https://visio.fixture.test';
const offer = { room: 'alegria-' + 'a'.repeat(24), domain: 'visio.fixture.test', jwt: 'fixture.jwt.signature' };

describe('native Jitsi intranet launcher', () => {
  it('pins the destination, title and browser permissions and keeps the token out of the frame URL', async () => {
    const container = document.createElement('div');
    const request = vi.fn(async () => Response.json(offer));
    await openMeetingFrame(container, intranet, visio, request);
    const iframe = container.querySelector('iframe');
    expect(iframe?.src).toBe(`${visio}/alegria-launcher/index.html`);
    expect(iframe?.title).toBe('Salon Alegria');
    expect(iframe?.allow).toContain('microphone');
    expect(iframe?.referrerPolicy).toBe('no-referrer');
    expect(request).toHaveBeenCalledWith(new URL(`${intranet}/api/sso/team/jitsi/rooms`), expect.objectContaining({ method: 'POST', credentials: 'same-origin' }));
  });

  it('refuses unknown domain or denied tool access before mounting the frame', async () => {
    const container = document.createElement('div');
    await expect(openMeetingFrame(container, intranet, visio, async () => Response.json({ ...offer, domain: 'other.fixture.test' }))).rejects.toThrow();
    await expect(openMeetingFrame(container, intranet, visio, async () => new Response(null, { status: 403 }))).rejects.toThrow('Ce compte');
    expect(container.children.length).toBe(0);
  });
});
