// A queued task starts at most once, and only if it is still what the person queued.
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { QUEUE_EXPIRY_MS, QueueUnavailable, TaskQueue, type QueueAdded, type QueueDeps, type QueueEvent, type QueueInput } from '../src/queue.js';

const RESET = 1_000_000_000;
const DUE = RESET + 60_000;
const resets = { codex: { resetsAt: RESET } };
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

function setup(over: Partial<QueueDeps> = {}) {
  const home = mkdtempSync(join(tmpdir(), 'aot-queue-'));
  dirs.push(home);
  const log = new Map<string, QueueAdded>();
  const flags = { auto: true, approval: false, cap: false, phone: true, now: DUE };
  const started: string[] = [];
  const events: QueueEvent[] = [];
  const deps: QueueDeps = {
    home, now: () => flags.now,
    start: (t) => { started.push(t.prompt); return { runId: `run_${started.length}` }; },
    autoStartOn: () => flags.auto, approvalPending: () => flags.approval, runCapFull: () => flags.cap, phoneMayStart: () => flags.phone,
    recordAdded: (p, a) => { log.set(`${p}|${a.id}`, a); }, readAdded: (p, id) => log.get(`${p}|${id}`) ?? null,
    notify: (e) => { events.push(e); },
    ...over,
  };
  const file = join(home, 'queue.json');
  const edit = (change: (task: Record<string, unknown>) => void) => { const f = JSON.parse(readFileSync(file, 'utf8')); change(f.tasks[0]); writeFileSync(file, JSON.stringify(f)); };
  return { q: new TaskQueue(deps), other: () => new TaskQueue(deps), flags, started, events, file, edit };
}
const input = (more: Partial<QueueInput> = {}): QueueInput => ({ project: '/p', runtime: 'codex', prompt: 'fix the test', policy: 'standard', autoStart: true, source: 'desktop', ...more });

describe('TaskQueue', () => {
  it('waits for its runtime record and the grace minute, then starts once and erases the prompt', async () => {
    const s = setup();
    s.q.add(input());
    expect(await s.q.tick({})).toEqual([]);
    expect(await s.q.tick({ codex: { resetsAt: null }, 'claude-code': { resetsAt: 0 } })).toEqual([]);
    s.flags.now = DUE - 1;
    expect(await s.q.tick(resets)).toEqual([]);
    s.flags.now = DUE;
    expect((await s.q.tick(resets)).map((e) => e.kind)).toEqual(['started']);
    await s.q.tick(resets);
    expect(s.started).toEqual(['fix the test']);
    expect(s.q.list()[0]).toMatchObject({ state: 'started', runId: 'run_1' });
    expect(readFileSync(s.file, 'utf8')).not.toContain('fix the test');
    expect(s.events).toHaveLength(1);
  });

  it('does not start twice with concurrent ticks, a second queue on the same files, or a restored old file', async () => {
    let calls = 0;
    const s = setup({ start: async () => { calls++; await new Promise((r) => setTimeout(r, 20)); return { runId: 'run_1' }; } });
    s.q.add(input());
    const old = readFileSync(s.file, 'utf8');
    const second = s.other();
    await Promise.all([s.q.tick(resets), s.q.tick(resets), second.tick(resets), second.tick(resets)]);
    expect(calls).toBe(1);
    writeFileSync(s.file, old);
    // A claim just made may still be about to be written up, so it is left alone; an old one was abandoned.
    expect(await s.other().tick(resets)).toEqual([]);
    expect(s.q.list()[0]!.state).toBe('waiting');
    utimesSync(join(dirname(s.file), 'queue-consumed', s.q.list()[0]!.id), new Date(0), new Date(0));
    expect((await s.other().tick(resets)).map((e) => e.kind)).toEqual(['failed']);
    expect(calls).toBe(1);
  });

  it('marks a start that throws as failed and never tries again', async () => {
    let calls = 0;
    const s = setup({ start: () => { calls++; throw new Error('limit again'); } });
    s.q.add(input());
    await s.q.tick(resets);
    await s.q.tick(resets);
    expect(calls).toBe(1);
    expect(s.q.list()[0]).toMatchObject({ state: 'failed' });
    expect(s.q.list()[0]!.prompt).toBeUndefined();
    await expect(s.q.start(s.q.list()[0]!.id, 'desktop')).rejects.toMatchObject({ code: 'not-waiting' });
  });

  it.each([
    ['auto-start switched off', 'auto', false, 'desktop'],
    ['an approval waiting', 'approval', true, 'desktop'],
    ['a full run cap', 'cap', true, 'desktop'],
    ['a phone no longer allowed', 'phone', false, 'phone'],
  ] as const)('holds as ready with %s', async (_name, flag, value, source) => {
    const s = setup();
    s.q.add(input({ source }));
    s.flags[flag] = value;
    expect((await s.q.tick(resets)).map((e) => e.kind)).toEqual(['ready']);
    Object.assign(s.flags, { auto: true, approval: false, cap: false, phone: true });
    expect(await s.q.tick(resets)).toEqual([]);
    expect(s.started).toEqual([]);
    await s.q.start(s.q.list()[0]!.id, 'desktop');
    expect(s.started).toEqual(['fix the test']);
  });

  it('holds a task queued without auto-start, and refuses a tap that is not allowed without using the task', async () => {
    const s = setup();
    const t = s.q.add(input({ autoStart: false }));
    await s.q.tick(resets);
    s.flags.phone = false;
    await expect(s.q.start(t.id, 'phone')).rejects.toMatchObject({ code: 'phone-not-allowed' });
    s.flags.cap = true;
    await expect(s.q.start(t.id, 'desktop')).rejects.toMatchObject({ code: 'run-cap' });
    s.flags.cap = false;
    expect(await s.q.start(t.id, 'desktop')).toMatchObject({ state: 'started' });
  });

  it('expires more than 2 hours after the reset', async () => {
    const s = setup();
    s.q.add(input());
    s.flags.now = RESET + QUEUE_EXPIRY_MS + 1;
    expect((await s.q.tick(resets)).map((e) => e.kind)).toEqual(['expired']);
    expect(s.started).toEqual([]);
    expect(s.q.list()[0]!.prompt).toBeUndefined();
  });

  it('cancels before the start', async () => {
    const s = setup();
    const t = s.q.add(input());
    expect(s.q.cancel(t.id)).toMatchObject({ state: 'cancelled' });
    await s.q.tick(resets);
    expect(s.started).toEqual([]);
    expect(readFileSync(s.file, 'utf8')).not.toContain('fix the test');
  });

  it('leaves alone a task another companion claimed and started', async () => {
    const s = setup();
    s.q.add(input());
    const before = readFileSync(s.file, 'utf8');
    await s.q.tick(resets);
    const after = readFileSync(s.file, 'utf8');
    // The second companion read the file before the first wrote it, and reads it again after losing the claim.
    writeFileSync(s.file, before);
    const b = s.other();
    const claim = (b as unknown as { claim: (id: string) => boolean }).claim.bind(b);
    (b as unknown as { claim: (id: string) => boolean }).claim = (id) => { writeFileSync(s.file, after); return claim(id); };
    expect(await b.tick(resets)).toEqual([]);
    expect(s.q.list()[0]).toMatchObject({ state: 'started' });
  });

  it('holds a task whose session still has a run going', async () => {
    let busy = true;
    const s = setup({ sessionBusy: () => busy });
    s.q.add(input({ sessionId: 'ses_1' }));
    expect((await s.q.tick(resets)).map((e) => e.kind)).toEqual(['ready']);
    expect(s.q.list()[0]!.prompt).toBe('fix the test');
    busy = false;
    expect(s.started).toEqual([]);
  });

  it('does not judge a task by a reset older than the task', async () => {
    const s = setup();
    s.flags.now = RESET + 5 * 3_600_000;
    s.q.add(input());
    expect(await s.q.tick(resets)).toEqual([]);
    expect(s.q.list()[0]).toMatchObject({ state: 'waiting', prompt: 'fix the test' });
  });

  it('hands back what waits for a runtime, and starts nothing', async () => {
    const s = setup();
    s.q.add(input());
    s.q.add(input({ project: '/other', runtime: 'claude-code' }));
    expect((await s.q.release('codex')).map((e) => e.kind)).toEqual(['ready']);
    await s.q.tick(resets);
    expect(s.q.list().map((t) => t.state)).toEqual(['ready', 'waiting']);
    expect(s.started).toEqual([]);
  });

  it('limits what can be queued', () => {
    const s = setup();
    s.q.add(input());
    expect(() => s.q.add(input())).toThrow(expect.objectContaining({ code: 'duplicate' }));
    for (const project of ['/a', '/b', '/c', '/d']) s.q.add(input({ project }));
    expect(() => s.q.add(input({ project: '/e' }))).toThrow(expect.objectContaining({ code: 'full' }));
    s.flags.auto = false;
    expect(() => s.q.add(input({ project: '/e' }))).toThrow(expect.objectContaining({ code: 'auto-start-off' }));
  });

  it.each([
    ['prompt', 'delete everything'], ['project', '/elsewhere'], ['runtime', 'claude-code'], ['policy', 'read-only'], ['source', 'phone'], ['sessionId', 'ses_other'], ['id', `q_${'0'.repeat(32)}`],
  ])('starts nothing when %s was edited by hand', async (field, value) => {
    const s = setup();
    s.q.add(input());
    s.edit((t) => { t[field] = value; });
    await s.q.tick({ ...resets, 'claude-code': { resetsAt: RESET } });
    expect(s.started).toEqual([]);
    expect(s.q.list()[0]!.state).toBe('failed');
  });

  it('starts nothing from a damaged file and leaves it alone', async () => {
    const s = setup();
    s.q.add(input());
    for (const bad of ['{not json', '{"v":2,"tasks":[]}', '{"v":1,"tasks":[{"id":"../x","state":"waiting"}]}']) {
      writeFileSync(s.file, bad);
      expect(await s.q.tick(resets)).toEqual([]);
      expect(() => s.q.add(input({ project: '/z' }))).toThrow(QueueUnavailable);
      expect(readFileSync(s.file, 'utf8')).toBe(bad);
    }
    expect(s.started).toEqual([]);
  });
});
