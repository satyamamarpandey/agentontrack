// The phone page's service worker is run here with a stand-in browser, to check what it will and will not keep.
// It must never keep another site's response (such as Firebase's), a write, or anything that is not the page shell or its built assets.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const source = readFileSync(resolve('apps/dashboard/public/sw.js'), 'utf8');

function boot() {
  const handlers: Record<string, (e: any) => void> = {};
  const stored: string[] = [];
  const cache = { addAll: async () => undefined, put: async (req: { url: string }) => { stored.push(req.url); } };
  const fetches: string[] = [];
  const shown: [string, any][] = [];
  const opened: string[] = [];
  const windows: { url: string; focus: () => void }[] = [];
  const ctx: any = {
    self: { addEventListener: (n: string, f: any) => { handlers[n] = f; }, skipWaiting: () => undefined, registration: { scope: 'https://example.test/agentontrack/dashboard/', showNotification: async (t: string, o: any) => { shown.push([t, o]); } }, clients: { claim: async () => undefined, matchAll: async () => windows, openWindow: async (u: string) => { opened.push(u); } } },
    location: { origin: 'https://example.test' },
    caches: { open: async () => cache, keys: async () => [], delete: async () => true, match: async () => undefined },
    fetch: async (req: { url: string }) => { fetches.push(req.url); return { ok: true, clone() { return this; } }; },
    URL, Response: { error: () => ({ error: true }) }, Promise,
  };
  vm.runInNewContext(source, ctx);
  const request = async (url: string, method = 'GET') => {
    let answer: Promise<unknown> | null = null;
    handlers.fetch!({ request: { url, method }, respondWith: (p: Promise<unknown>) => { answer = p; } });
    if (answer) await answer;
    await new Promise((ok) => setTimeout(ok, 5));
    return answer !== null;
  };
  const fire = async (name: string, e: object) => { let done: Promise<unknown> | null = null; handlers[name]!({ ...e, waitUntil: (p: Promise<unknown>) => { done = p; } }); await done; };
  return { request, stored, fetches, fire, shown, opened, windows };
}

describe('the phone page service worker', () => {
  it('keeps same-site built assets and the phone page shell', async () => {
    const sw = boot();
    await sw.request('https://example.test/agentontrack/dashboard/assets/mobile-abc.js');
    await sw.request('https://example.test/agentontrack/dashboard/?m=1');
    expect(sw.stored).toEqual(['https://example.test/agentontrack/dashboard/assets/mobile-abc.js', 'https://example.test/agentontrack/dashboard/?m=1']);
  });
  it('never keeps, or even handles, another site (Firebase, Google), a write, or any other path', async () => {
    const sw = boot();
    const handled = [
      await sw.request('https://firestore.googleapis.com/google.firestore.v1.Firestore/Listen/channel'),
      await sw.request('https://identitytoolkit.googleapis.com/v1/accounts:lookup'),
      await sw.request('https://example.test/agentontrack/dashboard/assets/x.js', 'POST'),
      await sw.request('https://example.test/agentontrack/account/'),
      await sw.request('https://example.test/api/anything'),
    ];
    expect(handled).toEqual([false, false, false, true, true]);
    expect(sw.stored).toEqual([]);
  });
  it('shows each pushed message, also one it cannot read', async () => {
    const sw = boot();
    await sw.fire('push', { data: { json: () => ({ title: 'AgentOnTrack', body: 'Codex: the usage limit has reset.' }) } });
    await sw.fire('push', { data: null });
    expect(sw.shown.map(([t, o]) => [t, o.body])).toEqual([['AgentOnTrack', 'Codex: the usage limit has reset.'], ['AgentOnTrack', 'Open to see what changed.']]);
    expect(sw.stored).toEqual([]);
  });
  it('opens the phone page under the base path on tap, or brings the open one forward', async () => {
    const sw = boot();
    let closed = 0; let focused = 0;
    const tap = () => sw.fire('notificationclick', { notification: { close: () => { closed++; } } });
    sw.windows.push({ url: 'https://example.test/agentontrack/dashboard/', focus: () => { throw new Error('the desktop page is not the phone page'); } });
    await tap();
    expect(sw.opened).toEqual(['https://example.test/agentontrack/dashboard/?m=1']);
    sw.windows.push({ url: 'https://example.test/agentontrack/dashboard/?m=1#m/c1', focus: () => { focused++; } });
    await tap();
    expect([sw.opened.length, focused, closed]).toEqual([1, 1, 2]);
  });
  it('has no mention of any account or data host in its source', () => {
    expect(source).not.toMatch(/firebase|googleapis|indexedDB|localStorage|token/i);
  });
});
