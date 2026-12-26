import { describe, expect, it } from 'vitest';
import { disablePush, enablePush, keyBytes, pushSupport, subscribedTo, type PushEnv, type PushManagerLike, type Subscription } from '../src/phone-push';

const env = (o: Partial<PushEnv> = {}): PushEnv => ({ userAgent: 'Mozilla/5.0 (Linux; Android 15)', touchPoints: 5, standalone: false, secure: true, serviceWorker: true, pushManager: true, permission: 'default', ...o });
const KEY = Buffer.from([4, ...Array.from({ length: 64 }, (_, i) => i + 190)]).toString('base64url');
const OTHER = Buffer.from([4, ...Array.from({ length: 64 }, () => 7)]).toString('base64url');

function browser(start: string | null = null) {
  const log: string[] = [];
  let current: Subscription | null = null;
  const make = (key: string): Subscription => ({ options: { applicationServerKey: keyBytes(key).buffer }, toJSON: () => ({ endpoint: 'e' }), unsubscribe: async () => { log.push('unsubscribe'); current = null; return true; } });
  if (start) current = make(start);
  const manager: PushManagerLike = { getSubscription: async () => current, subscribe: async (o) => { log.push(`subscribe ${o.userVisibleOnly}`); return (current = make(Buffer.from(o.applicationServerKey).toString('base64url'))); } };
  return { manager, log };
}

describe('phone notifications', () => {
  it('says what stands in the way', () => {
    expect(pushSupport(env())).toBe('ok');
    expect(pushSupport(env({ permission: 'denied' }))).toBe('denied');
    expect(pushSupport(env({ pushManager: false }))).toBe('unsupported');
    expect(pushSupport(env({ permission: null }))).toBe('unsupported');
    expect(pushSupport(env({ userAgent: 'iPhone', pushManager: false, permission: null }))).toBe('ios-home-screen');
    expect(pushSupport(env({ userAgent: 'Macintosh', touchPoints: 5 }))).toBe('ios-home-screen'); // an iPad asking for the desktop site
    expect(pushSupport(env({ userAgent: 'iPhone', standalone: true }))).toBe('ok');
  });
  it('asks first, subscribes with the key of the computer and tells the computer', async () => {
    const b = browser();
    const sent: unknown[] = [];
    await enablePush({ ask: async () => { b.log.push('ask'); return 'granted'; }, manager: b.manager, publicKey: KEY, relay: async (a, p) => { sent.push([a, p]); return undefined as never; } });
    expect(b.log).toEqual(['ask', 'subscribe true']);
    expect(sent).toEqual([['push.subscribe', { subscription: { endpoint: 'e' } }]]);
    expect(await subscribedTo(b.manager, KEY)).toBe(true);
    expect(await subscribedTo(b.manager, OTHER)).toBe(false);
  });
  it('subscribes to nothing when permission is refused', async () => {
    const b = browser();
    await expect(enablePush({ ask: async () => 'denied', manager: b.manager, publicKey: KEY, relay: async () => { throw new Error('not called'); } })).rejects.toThrow('not allowed');
    expect(b.log).toEqual([]);
  });
  it('replaces the subscription of another computer, and keeps none the computer refused', async () => {
    const b = browser(OTHER);
    await expect(enablePush({ ask: async () => 'granted', manager: b.manager, publicKey: KEY, relay: async () => { throw new Error('refused'); } })).rejects.toThrow('refused');
    expect(b.log).toEqual(['unsubscribe', 'subscribe true', 'unsubscribe']);
    expect(await b.manager.getSubscription()).toBeNull();
  });
  it('turns off on the phone even when the computer does not answer', async () => {
    const b = browser(KEY);
    await expect(disablePush(b.manager, async () => { throw new Error('offline'); })).rejects.toThrow('Turned off on this phone');
    expect(await b.manager.getSubscription()).toBeNull();
  });
});
