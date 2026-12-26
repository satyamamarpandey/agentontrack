// Usage limits, the queue and auto-start as wired into the companion. The "agents" are scripts that print what the CLIs print and the push
// service is a function: this does not test Claude Code, Codex, any model, a real limit or a real phone.
import { createECDH, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installHooks } from '@agentontrack/adapters';
import { Project, registerProject } from '@agentontrack/core';
import { createIdentity } from '@agentontrack/remote';
import { startCompanion, type Companion } from '../src/index.js';
import { PushService } from '../src/push.js';
import { TaskQueue, type QueueAdded } from '../src/queue.js';
import { newRemoteFile, saveRemote } from '../src/remote-host.js';

const SID = 'a1b2c3d4-0000-4000-8000-0123456789ab';
const FAKE_CLAUDE = `import { appendFileSync, readFileSync } from 'node:fs';
if (process.argv.includes('--no-session-persistence')) { process.stdin.resume(); process.stdin.on('end', () => { console.log('Fix the login crash.'); }); }
else {
  appendFileSync(process.env.RUNS_FILE, 'run\\n');
  const mode = readFileSync(process.env.MODE_FILE, 'utf8');
  console.log(JSON.stringify({ type: 'system', subtype: 'init', model: 'fake', session_id: '${SID}', slash_commands: [] }));
  if (mode === 'ok') console.log(JSON.stringify({ type: 'result', subtype: 'success', session_id: '${SID}', total_cost_usd: 0, duration_ms: 1, duration_api_ms: 1, num_turns: 1, modelUsage: {} }));
  else {
    if (mode === 'event') console.log(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: Math.floor(Date.now() / 1000) + 3600 } }));
    console.log(JSON.stringify({ type: 'result', subtype: 'error', is_error: true, session_id: '${SID}', result: mode === 'event' ? 'You hit your usage limit' : 'Usage limit reached, try again in 2 hours' }));
    process.exitCode = 1;
  }
}`;
const FAKE_CODEX = `import { createInterface } from 'node:readline';
import { readFileSync } from 'node:fs';
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  if (m.method === 'initialize') return out({ id: m.id, result: {} });
  if (m.method === 'account/rateLimits/read') return out({ id: m.id, result: JSON.parse(readFileSync(process.env.LIMITS_FILE, 'utf8')) });
  if (m.method === 'thread/start') return out({ id: m.id, result: { thread: { id: '0199a213-81c0-7800-8aa1-bbab2a035a53' } } });
  if (m.method === 'turn/start') { out({ id: m.id, result: { turn: { id: 't1' } } }); out({ method: 'turn/completed', params: { turn: { id: 't1', status: 'failed', error: { message: 'usage limit reached' } } } }); }
});`;
const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'cli', 'dist', 'index.js');
const HOUR = 3_600_000;

let dir: string; let home: string; let root: string; let c: Companion | null; let origin: string; let offset = 0;
let pushes: string[] = [];
const mode = (m: 'ok' | 'event' | 'text') => writeFileSync(process.env.MODE_FILE!, m);
const agentRuns = () => (existsSync(process.env.RUNS_FILE!) ? readFileSync(process.env.RUNS_FILE!, 'utf8').split('\n').filter(Boolean).length : 0);
const codexSays = (ordinaryUsageAllowed: boolean, resetsInSeconds: number) => writeFileSync(process.env.LIMITS_FILE!, JSON.stringify({ rateLimits: { ordinaryUsageAllowed, primary: { usedPercent: 100, resetsAt: Math.floor(Date.now() / 1000) + resetsInSeconds } } }));

const boot = async (extra: Partial<Parameters<typeof startCompanion>[0]> = {}) => {
  c = await startCompanion({
    root, home, uiDir: join(dir, 'ui'), claudeCommand: [process.execPath, join(dir, 'fake-claude.mjs')], codexCommand: [process.execPath, join(dir, 'fake-codex.mjs')], detectedAuthMode: () => 'subscription',
    limitTickMsForTests: 50, nowForTests: () => Date.now() + offset, ...extra,
    pushFetchForTests: (async (url: string) => { pushes.push(String(url)); return new Response(null, { status: 201 }); }) as typeof fetch,
  });
  origin = c.url.slice(0, -1);
};
beforeEach(() => {
  offset = 0; pushes = [];
  dir = mkdtempSync(join(tmpdir(), 'aot-auto-'));
  home = join(dir, 'home'); process.env.AGENTONTRACK_HOME = home;
  process.env.RUNS_FILE = join(dir, 'runs.log'); process.env.MODE_FILE = join(dir, 'mode'); process.env.LIMITS_FILE = join(dir, 'codex-limits.json');
  root = join(dir, 'repo'); mkdirSync(root);
  writeFileSync(join(dir, 'fake-claude.mjs'), FAKE_CLAUDE); writeFileSync(join(dir, 'fake-codex.mjs'), FAKE_CODEX);
  const p = new Project(root); p.human.setGoal({ statement: 'Fix the crash', scope: { include: ['**'] } }); p.close();
  installHooks('claude-code', root, 'agentontrack');
  mode('event');
});
afterEach(async () => { await c?.close(); c = null; for (const k of ['RUNS_FILE', 'MODE_FILE', 'LIMITS_FILE']) delete process.env[k]; try { rmSync(dir, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 }); } catch { /* temp */ } });

const pair = async () => {
  const r = await fetch(`${origin}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: c!.newPairingCode() }) });
  return { cookie: r.headers.get('set-cookie')!.split(';')[0]!, csrf: (await r.json()).csrf as string };
};
type S = Awaited<ReturnType<typeof pair>>;
const api = (s: S, path: string, body?: unknown) => fetch(`${origin}${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { cookie: s.cookie, 'x-agentontrack-csrf': s.csrf, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const get = async (s: S, path: string) => (await api(s, path)).json() as Promise<any>;
const post = async (s: S, path: string, body: unknown) => { const r = await api(s, path, body); return { status: r.status, body: await r.json() as any }; };
const proof = async (s: S) => { const ch = await (await api(s, '/api/challenge', {})).json(); return { challengeId: ch.challengeId, confirm: ch.code }; };
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const until = async <T>(fn: () => Promise<T | false | null | undefined>): Promise<T> => { for (let i = 0; i < 200; i++) { const v = await fn(); if (v) return v; await sleep(50); } throw new Error('timed out'); };
const runToEnd = async (s: S, runtime = 'claude-code') => {
  const r = await post(s, '/api/runs', { runtime, prompt: 'go', model: 'm1' });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return until(async () => ((await get(s, '/api/runs')) as any[]).find((x) => x.id === r.body.id && x.status !== 'running'));
};
const autoStart = async (s: S, enabled: boolean) => expect((await post(s, '/api/limits/autostart', enabled ? { enabled, ...(await proof(s)) } : { enabled })).status).toBe(200);
const queueTask = (s: S, extra: object = {}) => post(s, '/api/queue', { runtime: 'claude-code', prompt: 'Carry on with the crash', autoStart: true, ...extra });
const task = async (s: S, id: string) => ((await get(s, '/api/limits')).queue as any[]).find((t) => t.id === id);

describe('limit records', () => {
  it('is made from the rate_limit_event of a run that hit the limit, and cleared by a later run that succeeds', async () => {
    await boot();
    const s = await pair();
    expect((await get(s, '/api/limits'))).toMatchObject({ limits: [], queue: [], autoStart: false, push: { devices: 0 } });
    const before = Date.now();
    expect((await runToEnd(s) as any).status).toBe('stopped');
    const [record] = (await get(s, '/api/limits')).limits;
    expect(record).toMatchObject({ runtime: 'claude-code', source: 'provider', notifiedAt: null });
    expect(record.resetsAt).toBeGreaterThan(before + HOUR - 2000);
    mode('ok');
    await runToEnd(s);
    expect((await get(s, '/api/limits')).limits).toEqual([]);
  });
  it('takes the time from the error text when there is no event, and lets the person set it', async () => {
    mode('text');
    await boot();
    const s = await pair();
    await runToEnd(s);
    expect((await get(s, '/api/limits')).limits[0]).toMatchObject({ source: 'message' });
    const at = Date.now() + 3 * HOUR;
    expect((await post(s, '/api/limits/claude-code/time', { resetsAt: at })).body.limit).toMatchObject({ resetsAt: at, source: 'person' });
    expect((await post(s, '/api/limits/codex/time', { resetsAt: at })).status).toBe(404);
    expect((await post(s, '/api/limits/claude-code/time', { resetsAt: 5 })).status).toBe(400);
  });
  it('reads Codex limits after a Codex run hits one, and waits while Codex still says no', async () => {
    installHooks('codex', root, `"${process.execPath}" "${CLI}"`);
    codexSays(false, 3600);
    await boot();
    const s = await pair();
    const r = await post(s, '/api/runs', { runtime: 'codex', prompt: 'go', model: 'gpt-test', ...(await proof(s)) });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    await until(async () => (await get(s, '/api/limits')).limits.find((l: any) => l.runtime === 'codex' && l.source === 'provider'));
    codexSays(false, 3 * 3600);
    offset = HOUR + 61_000;
    const waiting = await until(async () => (await get(s, '/api/limits')).limits.find((l: any) => l.resetsAt > Date.now() + 2 * HOUR));
    expect(waiting).toMatchObject({ runtime: 'codex', notifiedAt: null });
  });
  it('does not expire a Codex task for the time Codex went on refusing', async () => {
    installHooks('codex', root, `"${process.execPath}" "${CLI}"`);
    codexSays(false, 3600);
    await boot();
    const s = await pair();
    await post(s, '/api/runs', { runtime: 'codex', prompt: 'go', model: 'gpt-test', ...(await proof(s)) });
    await until(async () => (await get(s, '/api/limits')).limits.find((l: any) => l.source === 'provider'));
    const id = (await queueTask(s, { runtime: 'codex', autoStart: false })).body.task.id as string;
    codexSays(false, -10); // refused, with no new time
    const record = async () => (await get(s, '/api/limits')).limits[0];
    for (const hours of [1.1, 2.5, 4]) {
      offset = hours * HOUR;
      await until(async () => (await record())?.refusedAt >= Date.now() + offset - 60_000);
    }
    codexSays(true, -10);
    offset = 4.2 * HOUR;
    const t = await until(async () => { const x = await task(s, id); return x?.state !== 'waiting' ? x : null; });
    expect(t.state).toBe('ready');
  });
  it('hands a waiting task back when a later run succeeds, without starting it', async () => {
    await boot();
    const s = await pair();
    await autoStart(s, true);
    await runToEnd(s);
    const id = (await queueTask(s)).body.task.id as string;
    mode('ok');
    await runToEnd(s);
    await until(async () => (await task(s, id))?.state === 'ready');
    offset = HOUR + 61_000;
    await sleep(250);
    expect(agentRuns()).toBe(2);
  });
});

describe('auto-start', () => {
  it('needs a person to turn it on', async () => {
    await boot();
    const s = await pair();
    expect((await post(s, '/api/limits/autostart', { enabled: true })).status).toBe(403);
    expect((await get(s, '/api/limits')).autoStart).toBe(false);
    expect(await queueTask(s)).toMatchObject({ status: 409, body: { code: 'auto-start-off' } });
    await autoStart(s, true);
    expect((await get(s, '/api/limits')).autoStart).toBe(true);
    await autoStart(s, false);
  });
  it('starts a queued task once at the reset, and not again after another limit or a restart', async () => {
    await boot();
    let s = await pair();
    await autoStart(s, true);
    await runToEnd(s);
    const q = await queueTask(s);
    expect(q.status, JSON.stringify(q.body)).toBe(200);
    await sleep(250);
    expect(agentRuns()).toBe(1);
    offset = HOUR + 61_000;
    const done = await until(async () => { const t = await task(s, q.body.task.id); return t?.state === 'started' && t.runId ? t : null; });
    expect(done.prompt).toBeUndefined();
    // The fake hits the limit again. The program queues nothing.
    await until(async () => ((await get(s, '/api/runs')) as any[]).every((x) => x.status !== 'running'));
    offset = 20 * HOUR;
    await sleep(300);
    expect(agentRuns()).toBe(2);
    await c!.close();
    await boot();
    s = await pair();
    await sleep(300);
    expect(agentRuns()).toBe(2);
    const p = new Project(root);
    const started = p.store.byType(['run.started']).filter((e) => e.payload?.source === 'deferred');
    expect(started).toHaveLength(1);
    expect(p.store.byType(['queue.added'])).toHaveLength(1);
    p.close();
  });
  it('starts nothing when the setting was switched off meanwhile, until the person taps', async () => {
    await boot();
    const s = await pair();
    await autoStart(s, true);
    await runToEnd(s);
    const id = (await queueTask(s)).body.task.id as string;
    await autoStart(s, false);
    offset = HOUR + 61_000;
    await until(async () => (await task(s, id))?.state === 'ready');
    await sleep(200);
    expect(agentRuns()).toBe(1);
    mode('ok');
    expect((await post(s, `/api/queue/${id}/start`, {})).body.task.state).toBe('started');
    expect((await post(s, `/api/queue/${id}/start`, {})).status).toBe(409);
    await until(async () => agentRuns() === 2);
  });
  it('does not hold a task queued after a reset against that old record', async () => {
    await boot();
    const s = await pair();
    await autoStart(s, true);
    await runToEnd(s);
    offset = 10 * HOUR;
    await until(async () => (await get(s, '/api/limits')).limits[0]?.notifiedAt);
    const id = (await queueTask(s)).body.task.id as string;
    await sleep(250);
    expect((await task(s, id)).state).toBe('waiting');
    expect(agentRuns()).toBe(1);
  });
  it('holds a task whose project was archived, and refuses the tap until it is brought back', async () => {
    await boot();
    const s = await pair();
    await autoStart(s, true);
    await runToEnd(s);
    const id = (await queueTask(s)).body.task.id as string;
    const project = registerProject(root).id;
    expect((await post(s, '/api/projects/update', { id: project, archived: true })).status).toBe(200);
    offset = HOUR + 61_000;
    await until(async () => (await task(s, id))?.state !== 'waiting');
    expect(await task(s, id)).toMatchObject({ state: 'ready', note: 'Not started: the project is archived.' });
    expect(await post(s, `/api/queue/${id}/start`, {})).toMatchObject({ status: 409, body: { code: 'project-archived' } });
    expect(agentRuns()).toBe(1);
    mode('ok');
    expect((await post(s, '/api/projects/update', { id: project, archived: false })).status).toBe(200);
    expect((await post(s, `/api/queue/${id}/start`, {})).body.task.state).toBe('started');
    await until(async () => agentRuns() === 2);
  });
  it('can be cancelled before it starts', async () => {
    await boot();
    const s = await pair();
    await autoStart(s, true);
    await runToEnd(s);
    const id = (await queueTask(s)).body.task.id as string;
    expect((await post(s, `/api/queue/${id}/cancel`, {})).body.task.state).toBe('cancelled');
    offset = HOUR + 61_000;
    await sleep(300);
    expect(agentRuns()).toBe(1);
  });
});

describe('what came from a phone', () => {
  /** A task as the phone's queue.add stores it: in the queue file, with its record in the project's log. */
  const fromPhone = (): string => {
    const q = new TaskQueue({
      home, autoStartOn: () => true, phoneMayStart: () => true, approvalPending: () => false, runCapFull: () => false, start: () => ({ runId: 'unused' }), notify: () => {}, readAdded: () => null,
      recordAdded: (project, added: QueueAdded) => { const p = new Project(project); p.store.append({ type: 'queue.added', actor: { kind: 'human' }, payload: { ...added } }); p.close(); },
    });
    return q.add({ project: registerProject(root).root, runtime: 'claude-code', prompt: 'From the phone', policy: 'standard', autoStart: true, source: 'phone' }).id;
  };
  const trustedPhone = async () => {
    const file = await newRemoteFile('pc');
    const phone = await createIdentity();
    file.devices.push({ did: 'phone-1', name: 'Phone', pub: phone.pub, fingerprint: 'AAAA', level: 'control', trustedAt: new Date().toISOString(), lastCtr: 0 });
    saveRemote(file);
    const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
    new PushService({ path: join(home, 'push.json') }).subscribe('phone-1', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') } });
  };

  it('does not start when phones may not start agents, and the trusted phone is told once', async () => {
    await boot();
    const s = await pair();
    await autoStart(s, true);
    await runToEnd(s);
    await trustedPhone();
    const id = fromPhone();
    offset = HOUR + 61_000;
    await until(async () => (await task(s, id))?.state === 'ready');
    await until(async () => pushes.length > 0);
    await sleep(250);
    expect(pushes).toHaveLength(1);
    expect(agentRuns()).toBe(1);
    expect((await get(s, '/api/limits')).push).toEqual({ devices: 1 });
  });
  it('is cancelled, and its notifications end, when the phone is revoked', async () => {
    await boot();
    const s = await pair();
    await autoStart(s, true);
    await runToEnd(s);
    await trustedPhone();
    const id = fromPhone();
    expect((await post(s, '/api/remote/devices/revoke', { did: 'phone-1' })).status).toBe(200);
    expect((await task(s, id)).state).toBe('cancelled');
    expect((await get(s, '/api/limits')).push).toEqual({ devices: 0 });
    offset = HOUR + 61_000;
    await sleep(300);
    expect(pushes).toEqual([]);
    expect(agentRuns()).toBe(1);
  });
});

describe('what a queued run may do and what an outside page is shown', () => {
  it('holds a phone-queued run to the spend cap the owner set for phones', async () => {
    mode('ok');
    await boot({ allowPaidApi: true, detectedAuthMode: () => 'api-key' });
    const s = await pair();
    const file = await newRemoteFile('pc'); file.maxUsdPerRun = 0.05; saveRemote(file);
    const p0 = new TaskQueue({
      home, autoStartOn: () => true, phoneMayStart: () => true, approvalPending: () => false, runCapFull: () => false, start: () => ({ runId: 'unused' }), notify: () => {}, readAdded: () => null,
      recordAdded: (project, added: QueueAdded) => { const p = new Project(project); p.store.append({ type: 'queue.added', actor: { kind: 'human' }, payload: { ...added } }); p.close(); },
    });
    const id = p0.add({ project: registerProject(root).root, runtime: 'claude-code', prompt: 'From the phone', policy: 'standard', autoStart: false, source: 'phone' }).id;
    expect((await post(s, `/api/queue/${id}/start`, {})).body.task.state).toBe('started');
    const p = new Project(root);
    expect(p.store.byType(['run.started']).at(-1)!.payload).toMatchObject({ source: 'deferred', maxBudgetUsd: 0.05 });
    p.close();
  });
  it('shows the terminal the project and prompt a queue start would run, whatever project the address names', async () => {
    const SITE = 'https://satyamamarpandey.github.io';
    const codes: string[] = [];
    await boot({ allowedOrigins: [SITE], onTerminalChallenge: (_code, action) => codes.push(action) });
    const s = await pair();
    const id = (await queueTask(s, { autoStart: false, prompt: 'Delete the old branches' })).body.task.id as string;
    const pr = await (await fetch(`${origin}/api/pair`, { method: 'POST', headers: { origin: SITE, 'content-type': 'application/json' }, body: JSON.stringify({ code: c!.newPairingCode() }) })).json();
    const r = await fetch(`${origin}/api/queue/${id}/start?project=somewhere-else`, { method: 'POST', headers: { origin: SITE, authorization: `Bearer ${pr.token}`, 'x-agentontrack-csrf': pr.csrf, 'content-type': 'application/json' }, body: '{}' });
    expect(r.status).toBe(428);
    expect(codes.at(-1)).toContain('in project repo:');
    expect(codes.at(-1)).toContain('"Delete the old branches"');
  });
});

describe('refine', () => {
  it('uses the chosen agent for claude-code and a local tidy for the rest', async () => {
    await boot();
    const s = await pair();
    expect((await post(s, '/api/refine', { text: 'um fix the the login crash', runtime: 'claude-code' })).body).toEqual({ text: 'Fix the login crash.', engine: 'claude-code' });
    expect((await post(s, '/api/refine', { text: 'um fix the the login crash', runtime: 'gemini' })).body).toEqual({ text: 'fix the login crash', engine: 'local' });
    expect((await post(s, '/api/refine', { text: 'x'.repeat(4001), runtime: 'gemini' })).status).toBe(400);
    expect(agentRuns()).toBe(0);
  });
});
