import { describe, expect, it } from 'vitest';
import { CONSENT_NOTICE } from '../src/dictation-core';
import { REFINE_MAX, RefineFlow, makeVoiceFlags, type RefineCall } from '../src/refine-core';

const make = (result: unknown = true) => {
  const sent: [string, string][] = []; let cleared = 0; let answer = result;
  const flow = new RefineFlow({ send: (a, t) => { sent.push([a, t]); return answer; }, onSent: () => { cleared++; } });
  return { flow, sent, cleared: () => cleared, answer: (v: unknown) => { answer = v; } };
};
const calls: string[] = [];
const refine: RefineCall = async (text, runtime) => { calls.push(`${runtime}:${text}`); return { text: 'Fix the parser.', engine: 'codex' }; };
const input = { action: 'start', text: 'um fix the the parser', runtime: 'codex', voiced: true, refine };

describe('refine then review', () => {
  it('sends typed text at once and never refines it', async () => {
    const { flow, sent } = make(); calls.length = 0;
    await flow.submit({ ...input, voiced: false });
    expect(sent).toEqual([['start', input.text]]); expect(calls).toEqual([]); expect(flow.getSnapshot().phase).toBe('idle');
  });
  it('shows dictated text refined and sends nothing until the second press, with the edit', async () => {
    const { flow, sent, cleared } = make(); calls.length = 0;
    await flow.submit(input);
    expect(calls).toEqual(['codex:um fix the the parser']); expect(sent).toEqual([]);
    expect(flow.getSnapshot()).toMatchObject({ phase: 'review', refined: 'Fix the parser.', engine: 'codex' });
    await flow.submit(input); // a second first-press while reviewing does nothing
    expect(sent).toEqual([]);
    flow.edit('Fix the date parser.'); await flow.send('refined');
    expect(sent).toEqual([['start', 'Fix the date parser.']]); expect(cleared()).toBe(1); expect(flow.getSnapshot().phase).toBe('idle');
  });
  it('can send the words as said, and keeps the review when sending fails', async () => {
    const { flow, sent, cleared, answer } = make(false);
    await flow.submit(input); await flow.send('original');
    expect(flow.getSnapshot()).toMatchObject({ phase: 'review', sending: false }); expect(cleared()).toBe(0);
    answer(undefined); await flow.send('original');
    expect(sent.at(-1)).toEqual(['start', input.text]); expect(cleared()).toBe(1);
  });
  it('sends once for two quick second presses', async () => {
    const { flow, sent } = make();
    await flow.submit(input); await Promise.all([flow.send('refined'), flow.send('refined')]);
    expect(sent).toHaveLength(1);
  });
  it('drops a late answer after the box changed', async () => {
    const { flow, sent } = make();
    let done!: () => void;
    const slow: RefineCall = () => new Promise((ok) => { done = () => ok({ text: 'late', engine: 'local' }); });
    const first = flow.submit({ ...input, refine: slow });
    flow.textChanged(input.text); expect(flow.getSnapshot().phase).toBe('refining');
    flow.textChanged('something else'); done(); await first;
    expect(flow.getSnapshot().phase).toBe('idle'); expect(sent).toEqual([]);
  });
  it('says so when the text could not be refined, and still waits for the second press', async () => {
    const { flow, sent } = make();
    await flow.submit({ ...input, refine: async () => { throw new Error('offline'); } });
    expect(flow.getSnapshot()).toMatchObject({ phase: 'review', refined: input.text, engine: null, note: 'Not refined: offline' });
    flow.cancel(); calls.length = 0;
    await flow.submit({ ...input, text: 'a'.repeat(REFINE_MAX + 1) });
    expect(calls).toEqual([]); expect(flow.getSnapshot()).toMatchObject({ phase: 'review', engine: null }); expect(sent).toEqual([]);
  });
});

describe('voiced flag', () => {
  it('survives in tab storage and clears, also when storage is blocked', () => {
    const m = new Map<string, string>();
    const storage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
    makeVoiceFlags(storage).set('new', true);
    const again = makeVoiceFlags(storage);
    expect(again.get('new')).toBe(true); again.set('new', false); expect(again.get('new')).toBe(false);
    const fail = () => { throw new Error('no'); };
    const blocked = makeVoiceFlags({ getItem: fail, setItem: fail, removeItem: fail });
    blocked.set('x', true); expect(blocked.get('x')).toBe(true);
  });
  it('the consent notice tells about the refine step and the provider', () => {
    expect(CONSENT_NOTICE).toMatch(/refined first/);
    expect(CONSENT_NOTICE).toMatch(/sends the text to that provider/);
  });
});
