import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from '../node_modules/react/index.js';
import { renderToStaticMarkup } from '../node_modules/react-dom/server.js';
import { Activity, Approvals, Evidence, Progress } from '../src/mobile';
import { omittedNote, sendPrompt, sessionModelOk, trimmedNote } from '../src/phone-call';
import { keepCurrent, newest, POLL_MS } from '../src/project-watch';
import { RemoteError } from '../src/remote-error';
import { opensWithoutProject } from '../src/screens';

const noop = async () => undefined;
const html = (c: unknown, props: object) => renderToStaticMarkup(createElement(c as never, props as never));
const progress = (s: object, agents: object[] = []) => html(Progress, { s, can: true, call: noop, send: noop, choices: { agents, models: [], err: '' }, refine: noop });

describe('a snapshot the computer cut down', () => {
  const trimmed = ['suggestions', 'receipts', 'queue', 'runs', 'approvals', 'plan'];
  const s = { trimmed, approvals: [], runs: [], receipts: [], suggestions: [], plan: null };
  it('never reads as empty', () => {
    expect(progress(s)).not.toMatch(/No plan yet|Nothing is suggested/);
    expect(html(Approvals, { s, can: true, call: noop })).not.toContain('Nothing is waiting');
    expect(html(Activity, { s, can: true, call: noop })).not.toContain('No run since');
    expect(html(Evidence, { s, be: {}, cid: 'c', project: 'p', online: true })).not.toContain('No receipt yet');
    expect(trimmedNote(s)).toContain('approvals');
  });
  it('still says empty when nothing was cut', () => {
    expect(progress({})).toContain('No plan yet');
    expect(html(Approvals, { s: {}, can: true, call: noop })).toContain('Nothing is waiting');
  });
  it('counts the projects left out of the list', () => {
    expect(omittedNote({ omitted: 3 })).toContain('3 projects not shown');
    expect(omittedNote({})).toBe('');
  });
});

describe('sending a prompt from the project page', () => {
  const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };
  const r = { cid: 'c', project: 'a'.repeat(24), agent: 'codex', model: 'haiku', prompt: 'Fix it' };
  const computer = (fail?: string) => { const sent: [string, any][] = []; return { sent, ask: async <T,>(action: string, params: object) => { sent.push([action, params]); if (fail && action === 'session.new') throw new RemoteError(fail, fail); return {} as T; } }; };
  it('uses session.new, which connects the agent', async () => {
    const c = computer(); await sendPrompt(c.ask, store(), r);
    expect(c.sent.map((x) => x[0])).toEqual(['session.new']);
  });
  it('falls back to run.start on a computer without it', async () => {
    const c = computer('unknown-action'); await sendPrompt(c.ask, store(), r);
    expect(c.sent.map((x) => x[0])).toEqual(['session.new', 'run.start']);
  });
  it('keeps the key when no answer came back, so a resend starts nothing twice', async () => {
    const c = computer('offline'); const k = store();
    for (let i = 0; i < 2; i++) await expect(sendPrompt(c.ask, k, r)).rejects.toThrow('may or may not');
    expect(c.sent[0]![1].idemKey).toBe(c.sent[1]![1].idemKey);
    expect(c.sent).toHaveLength(2);
  });
  it('offers provider/model names', () => expect(sessionModelOk('openrouter/some-model')).toBe(true));
  it('says an unused agent will be connected', () => expect(progress({}, [{ id: 'codex', name: 'Codex', canStart: true, connectsOnStart: true }])).toContain('will be connected'));
});

describe('a project the computer does not publish', () => {
  afterEach(() => { vi.useRealTimers(); });
  const run = async (publishedAt: string | undefined) => {
    vi.useFakeTimers();
    const ask = vi.fn(async () => ({ generatedAt: new Date().toISOString() })); const got = vi.fn();
    const stop = keepCurrent(ask, () => publishedAt, got, () => undefined, () => false);
    await vi.advanceTimersByTimeAsync(POLL_MS + 100);
    stop(); await vi.advanceTimersByTimeAsync(POLL_MS * 2);
    return { ask, got };
  };
  it('is asked for, and asked again while the screen is open', async () => {
    for (const old of [undefined, '2020-01-01T00:00:00Z']) { const { ask, got } = await run(old); expect(ask).toHaveBeenCalledTimes(2); expect(got).toHaveBeenCalledTimes(2); }
  });
  it('is left alone while it is being published', async () => { expect((await run(new Date().toISOString())).ask).not.toHaveBeenCalled(); });
  it('shows whichever copy is newer', () => {
    const at = (generatedAt: string) => ({ body: {}, generatedAt, stale: false });
    expect(newest(at('2026-01-01T00:00:00Z'), at('2026-01-02T00:00:00Z'))!.generatedAt).toContain('01-02');
  });
});

describe('a computer with no project yet', () => {
  it('can open Settings', () => { expect(opensWithoutProject('Settings')).toBe(true); expect(opensWithoutProject('Workspace')).toBe(false); });
});
