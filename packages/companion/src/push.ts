// Web Push from this computer to the person's own paired phones: RFC 8291 (aes128gcm) and RFC 8292 (VAPID) with node:crypto only, no server of ours in between.
// The keys and the subscriptions are kept in one small file (push.json), written atomically with the owner's permissions only. Subscriptions belong to a paired device id.
// An endpoint comes from a phone, so it is not trusted: only the browser push services' https hosts are accepted, and redirects are never followed.
import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export interface PushSubscriptionData { endpoint: string; keys: { p256dh: string; auth: string } }
export interface PushMessage { title: string; body: string }
export interface PushSendResult { did: string; ok: boolean; status?: number; removed?: boolean; error?: string }
export interface PushOptions {
  /** Where the keys and subscriptions live: `<AgentOnTrack home>/push.json`. */
  path: string;
  fetch?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
  /** The VAPID `sub` claim: a mailto: or https: contact, which the push service sees. The default names nobody. */
  subject?: string;
}
interface Vapid { publicKey: string; privateKey: string }
interface FileShape { v: 1; vapid: Vapid; subs: Record<string, PushSubscriptionData> }

export class PushUnavailable extends Error {}

const HOSTS = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'];
const SUBDOMAINS_ONLY = ['notify.windows.com'];
const RECORD_SIZE = 4096;
/** The push services accept a 4096 byte body: 86 bytes of header, the tag and the delimiter come out of that. */
const MAX_PLAINTEXT = 4096 - 86 - 17;
const TTL_SECONDS = 12 * 3600;

const b64u = (b: Uint8Array) => Buffer.from(b).toString('base64url');
function unb64u(s: unknown, length: number): Buffer | null {
  if (typeof s !== 'string' || s.length > 200 || !/^[A-Za-z0-9_-]+={0,2}$/.test(s)) return null;
  const b = Buffer.from(s, 'base64url');
  return b.length === length ? b : null;
}

/** The endpoint as it will be requested, or null when it is not one of the browser push services. */
export function checkPushEndpoint(endpoint: unknown): string | null {
  if (typeof endpoint !== 'string' || endpoint.length > 2048) return null;
  let u: URL;
  try { u = new URL(endpoint); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  const host = u.hostname;
  const known = HOSTS.some((h) => host === h || host.endsWith(`.${h}`)) || SUBDOMAINS_ONLY.some((h) => host.endsWith(`.${h}`));
  return known ? u.href : null;
}

function parseSubscription(input: unknown): PushSubscriptionData {
  const s = input as Partial<PushSubscriptionData> | null;
  const endpoint = checkPushEndpoint(s?.endpoint);
  if (!endpoint) throw new Error('That is not a push address of a supported browser.');
  const p256dh = unb64u(s?.keys?.p256dh, 65);
  const auth = unb64u(s?.keys?.auth, 16);
  if (!p256dh || !auth || p256dh[0] !== 4) throw new Error('The push subscription keys are not in the expected form.');
  try { const probe = createECDH('prime256v1'); probe.generateKeys(); probe.computeSecret(p256dh); } catch { throw new Error('The push subscription keys are not in the expected form.'); }
  return { endpoint, keys: { p256dh: b64u(p256dh), auth: b64u(auth) } };
}

/** RFC 8291 body for one message. `fixed` exists so the published test vector can be reproduced; leave it out otherwise. */
export function encryptPush(plaintext: Uint8Array, keys: PushSubscriptionData['keys'], fixed?: { salt: Uint8Array; privateKey: Uint8Array }): Buffer {
  if (plaintext.length > MAX_PLAINTEXT) throw new Error('The notification is too long.');
  const uaPublic = Buffer.from(keys.p256dh, 'base64url');
  const sender = createECDH('prime256v1');
  if (fixed) sender.setPrivateKey(fixed.privateKey); else sender.generateKeys();
  const asPublic = sender.getPublicKey();
  const salt = fixed ? Buffer.from(fixed.salt) : randomBytes(16);
  const info = (label: string) => Buffer.from(`${label}\0`);
  const ikm = Buffer.from(hkdfSync('sha256', sender.computeSecret(uaPublic), Buffer.from(keys.auth, 'base64url'), Buffer.concat([info('WebPush: info'), uaPublic, asPublic]), 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, info('Content-Encoding: aes128gcm'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, info('Content-Encoding: nonce'), 12));
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const sealed = Buffer.concat([cipher.update(plaintext), cipher.update(Buffer.from([2])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, sealed]);
}

/** The RFC 8292 Authorization header value for one push service origin. */
export function vapidAuthorization(endpoint: string, vapid: Vapid, subject: string, now = Date.now()): string {
  const part = (v: unknown) => b64u(Buffer.from(JSON.stringify(v)));
  const data = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })}`;
  const pub = Buffer.from(vapid.publicKey, 'base64url');
  const key = createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)), d: vapid.privateKey } });
  return `vapid t=${data}.${b64u(sign('sha256', Buffer.from(data), { key, dsaEncoding: 'ieee-p1363' }))}, k=${vapid.publicKey}`;
}

const validDid = (did: string) => /^[A-Za-z0-9_.:-]{1,128}$/.test(did) && did !== '__proto__';

export class PushService {
  private readonly fetch: typeof fetch;
  private readonly now: () => number;
  private readonly timeoutMs: number;
  private readonly subject: string;
  private readonly path: string;

  constructor(o: PushOptions) {
    this.path = o.path;
    this.fetch = o.fetch ?? ((...a) => fetch(...a));
    this.now = o.now ?? Date.now;
    this.timeoutMs = o.timeoutMs ?? 10_000;
    this.subject = o.subject ?? 'https://agentontrack.example.com';
  }

  /** Reads the file, making the keys the first time. A file that cannot be read is left alone: replacing it would silently end every subscription. */
  private load(): FileShape {
    if (!existsSync(this.path)) {
      const ecdh = createECDH('prime256v1');
      ecdh.generateKeys();
      const d = ecdh.getPrivateKey();
      const fresh: FileShape = { v: 1, vapid: { publicKey: b64u(ecdh.getPublicKey()), privateKey: b64u(Buffer.concat([Buffer.alloc(32 - d.length), d])) }, subs: {} };
      mkdirSync(dirname(this.path), { recursive: true });
      // Exclusive create: of two processes starting at once, one wins and the other reads its keys.
      try { writeFileSync(this.path, JSON.stringify(fresh), { mode: 0o600, flag: 'wx' }); return fresh; }
      catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
    }
    let f: FileShape;
    try { f = JSON.parse(readFileSync(this.path, 'utf8')) as FileShape; } catch { throw new PushUnavailable('The notification settings could not be read.'); }
    if (!f || f.v !== 1 || !unb64u(f.vapid?.publicKey, 65) || !unb64u(f.vapid?.privateKey, 32) || typeof f.subs !== 'object' || f.subs === null) throw new PushUnavailable('The notification settings are not in the expected form.');
    return f;
  }

  private save(f: FileShape): void {
    const tmp = `${this.path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(f), { mode: 0o600 });
    try { chmodSync(tmp, 0o600); } catch { /* not supported on this file system */ }
    renameSync(tmp, this.path);
  }

  /** The VAPID public key a phone subscribes with (base64url, uncompressed point). */
  publicKey(): string { return this.load().vapid.publicKey; }

  /** The paired devices that have a subscription. */
  devices(): string[] { return Object.keys(this.load().subs); }

  /** One subscription per paired device: a new one replaces the old. Throws on an address or keys that are not accepted. */
  subscribe(did: string, subscription: unknown): void {
    if (!validDid(did)) throw new Error('Unknown device.');
    const sub = parseSubscription(subscription);
    const f = this.load();
    // The same browser address under an older pairing belongs to the newer one, so it is not notified twice.
    for (const [other, s] of Object.entries(f.subs)) if (s.endpoint === sub.endpoint) delete f.subs[other];
    f.subs[did] = sub;
    this.save(f);
  }

  /** Also what revoking a device calls. */
  unsubscribe(did: string): boolean {
    const f = this.load();
    if (!Object.hasOwn(f.subs, did)) return false;
    delete f.subs[did];
    this.save(f);
    return true;
  }

  /** Drops every subscription whose device is no longer trusted (revoked while the link was not running). */
  retain(trusted: Iterable<string>): void {
    const keep = new Set(trusted);
    const f = this.load();
    const gone = Object.keys(f.subs).filter((did) => !keep.has(did));
    if (!gone.length) return;
    for (const did of gone) delete f.subs[did];
    this.save(f);
  }

  /** Sends to one device. A failed delivery is a result, not an exception. */
  async send(did: string, message: PushMessage): Promise<PushSendResult> {
    const f = this.load();
    const sub = Object.hasOwn(f.subs, did) ? f.subs[did] : undefined;
    if (!sub) return { did, ok: false, error: 'not subscribed' };
    let request: { url: string; init: RequestInit };
    try {
      const { endpoint, keys } = parseSubscription(sub); // the file is checked again, not only the phone's request
      const body = encryptPush(Buffer.from(JSON.stringify({ title: message.title, body: message.body })), keys);
      request = {
        url: endpoint,
        init: {
          method: 'POST', redirect: 'error', body: new Uint8Array(body),
          headers: { Authorization: vapidAuthorization(endpoint, f.vapid, this.subject, this.now()), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(TTL_SECONDS), Urgency: 'high' },
        },
      };
    } catch (e) { return { did, ok: false, error: (e as Error).message }; }
    let res: Response;
    try { res = await this.fetch(request.url, { ...request.init, signal: AbortSignal.timeout(this.timeoutMs) }); }
    catch { return { did, ok: false, error: 'the push service could not be reached' }; } // the error text could carry the address
    void res.body?.cancel().catch(() => {});
    if (res.status === 404 || res.status === 410) {
      // Read again: the phone may have subscribed anew while the request was in flight.
      const now = this.load();
      if (now.subs[did]?.endpoint !== sub.endpoint) return { did, ok: false, status: res.status };
      delete now.subs[did];
      this.save(now);
      return { did, ok: false, status: res.status, removed: true };
    }
    return { did, ok: res.ok, status: res.status };
  }

  /** Sends to every subscribed device. */
  async notifyAll(message: PushMessage): Promise<PushSendResult[]> {
    return Promise.all(this.devices().map((did) => this.send(did, message)));
  }
}
