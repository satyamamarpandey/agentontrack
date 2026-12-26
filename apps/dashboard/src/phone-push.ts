// "Notify me when a limit resets" on the phone (docs/product/VOICE_LIMITS_AUTOSTART.md, section 4). The browser and the relay call are handed in, so it is testable in node.
// Permission is asked only from a tap, and the computer's key is fetched before the tap: a browser (Safari most of all) drops the tap if a round trip comes first.

export type PushSupport = 'ok' | 'ios-home-screen' | 'unsupported' | 'denied';
export interface PushEnv { userAgent: string; touchPoints: number; standalone: boolean; secure: boolean; serviceWorker: boolean; pushManager: boolean; permission: string | null }

export function pushSupport(e: PushEnv): PushSupport {
  const ios = /iPhone|iPad|iPod/.test(e.userAgent) || (/Macintosh/.test(e.userAgent) && e.touchPoints > 1);
  if (ios && !e.standalone) return 'ios-home-screen';
  if (!e.secure || !e.serviceWorker || !e.pushManager || e.permission === null) return 'unsupported';
  return e.permission === 'denied' ? 'denied' : 'ok';
}

export const PUSH_TEXT: Record<Exclude<PushSupport, 'ok'>, string> = {
  'ios-home-screen': 'On an iPhone or iPad, notifications work only from the Home Screen (iOS 16.4 or later). In Safari tap Share, then Add to Home Screen, and open AgentOnTrack from there. It may ask you to sign in and connect this phone again.',
  unsupported: 'This browser cannot receive notifications from this page. On Android, use Chrome.',
  denied: 'Notifications are blocked for this site. Allow them in your browser or phone settings, then come back.',
};

export const browserPushEnv = (): PushEnv => ({
  userAgent: navigator.userAgent, touchPoints: navigator.maxTouchPoints ?? 0,
  standalone: (navigator as { standalone?: boolean }).standalone === true || (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches),
  secure: window.isSecureContext, serviceWorker: 'serviceWorker' in navigator, pushManager: 'PushManager' in window,
  permission: 'Notification' in window ? Notification.permission : null,
});

export function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const raw = atob(base64url.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(base64url.length / 4) * 4, '='));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export interface Subscription { options: { applicationServerKey: ArrayBuffer | null }; toJSON(): unknown; unsubscribe(): Promise<boolean> }
export interface PushManagerLike { getSubscription(): Promise<Subscription | null>; subscribe(o: { userVisibleOnly: boolean; applicationServerKey: Uint8Array<ArrayBuffer> }): Promise<Subscription> }
export type Relay = <T>(action: string, params?: object) => Promise<T>;

/** Whether this browser's one subscription was made with this computer's key. */
export async function subscribedTo(manager: PushManagerLike, publicKey: string): Promise<boolean> {
  const has = (await manager.getSubscription())?.options.applicationServerKey;
  if (!has) return false;
  const a = new Uint8Array(has); const b = keyBytes(publicKey);
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** Call straight from the tap. A browser holds one subscription per site, so one made for another computer is replaced. */
export async function enablePush(o: { ask: () => Promise<string>; manager: PushManagerLike; publicKey: string; relay: Relay }): Promise<void> {
  if (await o.ask() !== 'granted') throw new Error('Notifications were not allowed, so nothing was turned on.');
  const old = await o.manager.getSubscription();
  if (old && !(await subscribedTo(o.manager, o.publicKey))) await old.unsubscribe();
  const sub = await o.manager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(o.publicKey) });
  try { await o.relay('push.subscribe', { subscription: sub.toJSON() }); }
  catch (e) { await sub.unsubscribe().catch(() => false); throw e; } // the computer does not have it, so the screen must not say it is on
}

/** The phone's side goes first: that stops delivery even when the computer cannot be told. */
export async function disablePush(manager: PushManagerLike, relay: Relay): Promise<void> {
  await (await manager.getSubscription())?.unsubscribe();
  await relay('push.unsubscribe').catch(() => { throw new Error('Turned off on this phone. The computer did not answer; it drops the address when a delivery to it fails.'); });
}

/** On sign-out: this browser stops receiving. */
export async function dropPushSubscription(): Promise<void> {
  try { await (await (await navigator.serviceWorker.getRegistration(import.meta.env.BASE_URL))?.pushManager.getSubscription())?.unsubscribe(); } catch { /* no push here */ }
}
