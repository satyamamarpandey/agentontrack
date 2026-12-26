import { afterEach, describe, expect, it } from 'vitest';
import { createDecipheriv, createECDH, createHmac, createPublicKey, randomBytes, verify, type ECDH } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkPushEndpoint, encryptPush, PushService, PushUnavailable } from '../src/push.js';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'aot-push-')); dirs.push(d); return join(d, 'push.json'); };

const phone = () => {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return { ecdh, auth, sub: (endpoint = 'https://fcm.googleapis.com/fcm/send/abc') => ({ endpoint, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } }) };
};

/** The receiving side of RFC 8291, written from HMAC steps and not from the code under test. */
function decrypt(body: Buffer, ua: ECDH, auth: Buffer): string {
  const mac = (key: Buffer, data: Buffer) => createHmac('sha256', key).update(data).digest();
  const one = Buffer.from([1]);
  const salt = body.subarray(0, 16);
  const idlen = body.readUInt8(20);
  const asPublic = body.subarray(21, 21 + idlen);
  const data = body.subarray(21 + idlen);
  const ikm = mac(mac(auth, ua.computeSecret(asPublic)), Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPublic, one]));
  const prk = mac(salt, ikm);
  const d = createDecipheriv('aes-128-gcm', mac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16), mac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12));
  d.setAuthTag(data.subarray(data.length - 16));
  const plain = Buffer.concat([d.update(data.subarray(0, data.length - 16)), d.final()]);
  expect(plain[plain.length - 1]).toBe(2);
  return plain.subarray(0, plain.length - 1).toString('utf8');
}

type Call = { url: string; init: RequestInit };
const fakeFetch = (calls: Call[], status = () => 201) => (async (url: unknown, init?: RequestInit) => { calls.push({ url: String(url), init: init! }); return new Response(null, { status: status() }); }) as typeof fetch;

describe('web push encryption', () => {
  it('reproduces the RFC 8291 Appendix A vector', () => {
    const u = (s: string) => Buffer.from(s, 'base64url');
    const body = encryptPush(
      u('V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24'),
      { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
      { salt: u('DGv6ra1nlYgDCS1FRnbzlw'), privateKey: u('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw') },
    );
    expect(body.toString('base64url')).toBe('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
  });

  it('refuses a message that does not fit one record', () => {
    expect(() => encryptPush(Buffer.alloc(3994), phone().sub().keys)).toThrow(/too long/);
  });
});

describe('push endpoints', () => {
  it('accepts the browser push services only', () => {
    for (const ok of ['https://fcm.googleapis.com/fcm/send/x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/x', 'https://api.web.push.apple.com/x', 'https://wns2-by3p.notify.windows.com/w/?token=x', 'https://fcm.googleapis.com:443/x'])
      expect(checkPushEndpoint(ok), ok).not.toBeNull();
    for (const bad of ['http://fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://u:p@fcm.googleapis.com/x', 'https://u@fcm.googleapis.com/x', 'https://evilfcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.test/x', 'https://notify.windows.com/x',
      'https://evilnotify.windows.com/x', 'https://googleapis.com/x', 'https://127.0.0.1/x', 'https://evil.test/https://fcm.googleapis.com', 'https://evil.test\\@fcm.googleapis.com/', 'not a url', ''])
      expect(checkPushEndpoint(bad), bad).toBeNull();
  });
});

describe('PushService', () => {
  it('makes the VAPID keys once and keeps them', () => {
    const path = tmp();
    const key = new PushService({ path }).publicKey();
    expect(Buffer.from(key, 'base64url')).toHaveLength(65);
    expect(new PushService({ path }).publicKey()).toBe(key);
  });

  it('leaves an unreadable file alone', () => {
    const path = tmp();
    writeFileSync(path, '{broken');
    expect(() => new PushService({ path }).publicKey()).toThrow(PushUnavailable);
    expect(readFileSync(path, 'utf8')).toBe('{broken');
  });

  it('refuses a bad subscription and stores nothing', () => {
    const s = new PushService({ path: tmp() });
    const p = phone();
    expect(() => s.subscribe('d1', p.sub('https://evil.test/x'))).toThrow();
    expect(() => s.subscribe('d1', { ...p.sub(), keys: { ...p.sub().keys, auth: 'short' } })).toThrow();
    expect(() => s.subscribe('d1', { ...p.sub(), keys: { ...p.sub().keys, p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString('base64url') } })).toThrow();
    expect(() => s.subscribe('__proto__', p.sub())).toThrow();
    expect(() => s.subscribe('d1', null)).toThrow();
    expect(s.devices()).toEqual([]);
  });

  it('keys subscriptions by device and drops the ones that are no longer trusted', () => {
    const s = new PushService({ path: tmp() });
    s.subscribe('d1', phone().sub('https://web.push.apple.com/1'));
    s.subscribe('d2', phone().sub('https://web.push.apple.com/2'));
    s.subscribe('d3', phone().sub('https://web.push.apple.com/2'));
    expect(s.devices()).toEqual(['d1', 'd3']);
    s.retain(['d3']);
    expect(s.devices()).toEqual(['d3']);
    expect(s.unsubscribe('d3')).toBe(true);
    expect(s.unsubscribe('d3')).toBe(false);
  });

  it('sends an encrypted, signed request that does not follow redirects', async () => {
    const calls: Call[] = [];
    const now = 1_800_000_000_000;
    const s = new PushService({ path: tmp(), fetch: fakeFetch(calls), now: () => now });
    const p = phone();
    s.subscribe('d1', p.sub());
    expect(await s.notifyAll({ title: 'Limit reset', body: 'Claude Code is ready.' })).toEqual([{ did: 'd1', ok: true, status: 201 }]);
    const { url, init } = calls[0]!;
    expect(url).toBe('https://fcm.googleapis.com/fcm/send/abc');
    expect(init.redirect).toBe('error');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const h = init.headers as Record<string, string>;
    expect(h['Content-Encoding']).toBe('aes128gcm');
    expect(Number(h.TTL)).toBeGreaterThan(0);
    expect(JSON.parse(decrypt(Buffer.from(init.body as Uint8Array), p.ecdh, p.auth))).toEqual({ title: 'Limit reset', body: 'Claude Code is ready.' });

    const [, jwt, k] = /^vapid t=([^,]+), k=(.+)$/.exec(h.Authorization!)!;
    expect(k).toBe(s.publicKey());
    const [head, claims, signature] = jwt!.split('.') as [string, string, string];
    const pub = Buffer.from(k!, 'base64url');
    const key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') } });
    expect(Buffer.from(signature, 'base64url')).toHaveLength(64);
    expect(verify('sha256', Buffer.from(`${head}.${claims}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'))).toBe(true);
    expect(JSON.parse(Buffer.from(head, 'base64url').toString())).toEqual({ typ: 'JWT', alg: 'ES256' });
    expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toMatchObject({ aud: 'https://fcm.googleapis.com', exp: now / 1000 + 43200, sub: expect.stringMatching(/^(https|mailto):/) });
  });

  it('removes a subscription on 404 and 410, and keeps it on other failures', async () => {
    let status = 500;
    const s = new PushService({ path: tmp(), fetch: fakeFetch([], () => status) });
    for (const gone of [404, 410]) {
      s.subscribe('d1', phone().sub());
      status = 500;
      expect(await s.send('d1', { title: 't', body: 'b' })).toEqual({ did: 'd1', ok: false, status: 500 });
      expect(s.devices()).toEqual(['d1']);
      status = gone;
      expect(await s.send('d1', { title: 't', body: 'b' })).toEqual({ did: 'd1', ok: false, status: gone, removed: true });
      expect(s.devices()).toEqual([]);
    }
  });

  it('keeps a subscription made while the old one was being refused', async () => {
    const path = tmp();
    const s: PushService = new PushService({ path, fetch: (async () => { s.subscribe('d1', phone().sub('https://web.push.apple.com/new')); return new Response(null, { status: 410 }); }) as typeof fetch });
    s.subscribe('d1', phone().sub('https://web.push.apple.com/old'));
    expect(await s.send('d1', { title: 't', body: 'b' })).toEqual({ did: 'd1', ok: false, status: 410 });
    expect(s.devices()).toEqual(['d1']);
  });

  it('reports a network failure without the address, and never calls a tampered one', async () => {
    const path = tmp();
    let calls = 0;
    const s = new PushService({ path, fetch: (async (url: unknown) => { calls++; throw new Error(`failed ${String(url)}`); }) as typeof fetch });
    s.subscribe('d1', phone().sub());
    expect(await s.send('d1', { title: 't', body: 'b' })).toEqual({ did: 'd1', ok: false, error: 'the push service could not be reached' });
    writeFileSync(path, readFileSync(path, 'utf8').replace('fcm.googleapis.com', 'evil.test'));
    expect((await s.send('d1', { title: 't', body: 'b' })).ok).toBe(false);
    expect(calls).toBe(1);
  });
});
