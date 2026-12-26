import { describe, expect, it } from 'vitest';
import { makeExecutor } from '../../../packages/companion/src/remote-actions';
import { folderCreateParams, folderListParams, folderOpenParams, projectParams, sessionModelOk, startWithNote } from '../src/phone-call';
import { RefineFlow } from '../src/refine-core';

const project = 'a'.repeat(24);
const id = `q_${'0'.repeat(32)}`;
// Every action a project screen sends through its `call`, with the params as the UI writes them.
const SENT: [string, object][] = [
  ['queue.cancel', { id }], ['queue.start', { id }], ['limits.time', { runtime: 'codex', resetsAt: Date.now() + 60_000 }],
  ['run.start', { prompt: 'Fix it', agent: 'codex', model: 'haiku' }], ['run.start', { prompt: 'Phase one', phaseId: 'p1', extra: '' }],
  ['queue.add', { runtime: 'codex', prompt: 'Fix it', policy: 'standard', autoStart: false }],
  ['plan.loop', { phaseId: 'p1', rounds: 3 }], ['plan.verify', { phaseId: 'p1' }], ['plan.state', { phaseId: 'p1', state: 'paused' }],
  ['plan.continue', { maxPhases: 1 }], ['plan.continue', { stop: true }], ['run.stop', { runId: 'run_abc' }],
  ['approval.decide', { id: 'apr_1', decision: 'deny' }], ['handoff.create', { from: 'codex', to: 'claude-code' }],
  ['handoffs.list', {}], ['handoff.accept', { id: 'h1', to: 'codex' }],
];

describe('what the phone sends for a project', () => {
  it('passes the computer\'s strict schema for every action', async () => {
    const exec = makeExecutor({ registry: () => [] } as never);
    for (const [action, params] of SENT) {
      // Anything past the schema may fail for lack of a real computer; only the schema refusal matters here.
      const code = await exec(action, projectParams(project, action, params), { did: 'd', device: { fingerprint: 'f' } } as never).then(() => 'ok', (e: { code?: string; message: string }) => (e.code === 'bad-request' ? `${action}: ${e.message}` : 'ok'));
      expect(code).toBe('ok');
    }
  });
});

describe('the note added to a phase', () => {
  it('leaves the box once a dictated note has been reviewed and sent', async () => {
    let box = 'um add the the tests'; const sent: string[] = [];
    const flow = new RefineFlow({ send: (_a, t) => startWithNote(async () => { sent.push(t); return {}; }, t, () => { box = ''; }) });
    await flow.submit({ action: 'p1', text: box, runtime: 'local', voiced: true, refine: async () => ({ text: 'Add the tests.', engine: 'local' }) });
    await flow.send('refined');
    expect(sent).toEqual(['Add the tests.']); expect(box).toBe('');
  });
  it('stays when the start failed', async () => {
    let cleared = false;
    expect(await startWithNote(async () => undefined, 'note', () => { cleared = true; })).toBe(false);
    expect(cleared).toBe(false);
  });
});

describe('what the phone sends for folders, sessions and goals', () => {
  const root = `root_${'a'.repeat(12)}`;
  const exec = makeExecutor({ registry: () => [], allowMobileExecution: () => true } as never);
  const answer = (action: string, params: object) => exec(action, params, { did: 'd', device: { fingerprint: 'f' } } as never).then(() => 'ok', (e: { code?: string; message: string }) => (e.code === 'bad-request' ? e.message : 'ok'));
  it('passes the strict schemas', async () => {
    const sent: [string, object][] = [
      ['folders.roots', {}], ['folders.list', folderListParams(root, [])], ['folders.list', folderListParams(root, ['a', 'b c'], 3)],
      ['folders.create', folderCreateParams(root, ['a'], 'new')], ['folders.open', folderOpenParams(root, ['a'])],
      ['sessions.running', {}], ['goal.set', projectParams(project, 'goal.set', { statement: 'Ship it' })],
    ];
    for (const [action, params] of sent) expect(await answer(action, params), action).toBe('ok');
  });
  it('offers only model names that session.new accepts', async () => {
    for (const model of ['haiku', 'gpt-5.1:high', 'provider/model']) {
      const got = await answer('session.new', { v: 1, idemKey: 'k'.repeat(24), project, agent: 'opencode', model, policy: 'standard', prompt: 'Fix it' });
      expect(got === 'ok', model).toBe(sessionModelOk(model));
    }
  });
});
