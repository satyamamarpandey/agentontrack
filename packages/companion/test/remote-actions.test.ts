// What a phone can and cannot do, run against a real project and the real engine. The deps that would start an agent are recorders:
// this tests validation, scoping and approval rules. Starting a real agent from a phone is tested end to end in the emulator job.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { classifyCommand, decompose, Project, type ProjectFacts, type Registered } from '@agentontrack/core';
import { makeExecutor, snapshotOf, type ExecDeps } from '../src/remote-actions.js';
import { Refusal, type HostContext, type TrustedDevice } from '../src/remote-host.js';

const facts: ProjectFacts = { testCommand: null, testCommandSource: null, protectedPaths: [], meanSecondsPerTask: null, tasksInHistory: 0 };
let dir: string; let root: string; let p: Project; let entry: Registered;
let calls: { fn: string; args: unknown[] }[]; let exec: ReturnType<typeof makeExecutor>; let maxUsd = 1; let unattended = false; let mobile = true;
const device = { did: 'd1', name: 'Phone', fingerprint: 'AAAA-BBBB', level: 'control' } as TrustedDevice;
const ctx: HostContext = { did: 'd1', device };
const run = (action: string, params: unknown = {}) => exec(action, params, ctx);
const refused = async (action: string, params: unknown) => { try { await run(action, params); return 'ran'; } catch (e) { return e instanceof Refusal ? e.code : `error:${(e as Error).message}`; } };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'aot-ra-'));
  process.env.AGENTONTRACK_HOME = join(dir, 'home');
  root = join(dir, 'secret-folder-name'); mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'README.md'), '# Notes\nhello');
  writeFileSync(join(root, 'src', 'code.ts'), 'export const a = 1;');
  writeFileSync(join(root, '.env'), 'TOKEN=abc');
  writeFileSync(join(root, 'GOAL.md'), 'private goal text');
  writeFileSync(join(root, 'big.md'), 'x'.repeat(250_000));
  p = new Project(root);
  p.human.setGoal({ statement: 'Fix a bug', scope: { include: ['src/**'] } });
  p.human.createTask({ id: 't1', title: 'Task one', criteria: [] });
  entry = { id: 'proj1', name: 'My project', root } as Registered;
  calls = [];
  const rec = (fn: string, ret: unknown) => (...args: unknown[]) => { calls.push({ fn, args }); return ret as never; };
  exec = makeExecutor({
    registry: () => [entry], projectFor: () => ({ entry, p }), isRunning: () => false, stopRun: (_p, id) => { calls.push({ fn: 'stopRun', args: [id] }); return id === 'run_live'; },
    recentRuns: () => [], startPhase: rec('startPhase', { id: 'run_a', status: 'running' }), startPrompt: rec('startPrompt', { id: 'run_b', status: 'running' }),
    continuePlan: rec('continuePlan', { started: true, note: 'x' }), loopPhase: rec('loopPhase', { started: true, note: 'x' }), cancelContinue: () => true, allowUnattended: () => unattended, models: async () => [], agents: async () => [], maxUsdPerRun: () => maxUsd, allowMobileExecution: () => mobile, version: 'test',
  } satisfies ExecDeps);
  maxUsd = 1; unattended = false; mobile = true;
});
afterEach(() => { p.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });

const pending = () => [...p.state().approvals.values()].filter((a) => a.status === 'pending');
const hold = (kind: 'push' | 'outside') => {
  if (kind === 'push') { const c = classifyCommand('git push origin main'); p.preAction({ runtime: 'claude-code', tool: 'Bash', effects: c.effects, opaque: false, coverage: 'enforced', rawInput: 'git push origin main' }); }
  else p.preAction({ runtime: 'claude-code', tool: 'Write', effects: [{ kind: 'fs.write', target: 'docs/outside.md' }], opaque: false, coverage: 'enforced', rawInput: 'write' });
  return pending().at(-1)!;
};

describe('starting an agent from a phone needs the owner to allow it at the computer', () => {
  const STARTS: [string, () => Record<string, unknown>][] = [
    ['run.start', () => ({ project: 'proj1', prompt: 'Fix it' })],
    ['run.start', () => ({ project: 'proj1', prompt: 'x', phaseId: p.state().plan!.doc.phases[0].id })],
    ['session.new', () => ({ v: 1, idemKey: 'k'.repeat(22), project: 'a'.repeat(24), agent: 'claude-code', prompt: 'Fix it' })],
    ['plan.continue', () => ({ project: 'proj1', maxPhases: 1 })],
    ['plan.loop', () => ({ project: 'proj1', phaseId: p.state().plan!.doc.phases[0].id, rounds: 1 })],
  ];
  it('refuses every action that starts an agent with mobile-execution-off when it is not allowed (the default), and starts nothing', async () => {
    p.human.approvePlan(p.savePlan(decompose('Fix a bug', facts)).sha, 1);
    mobile = false; unattended = true;
    for (const [action, params] of STARTS) expect(await refused(action, params()), action).toBe('mobile-execution-off');
    expect(calls.filter((c) => ['startPhase', 'startPrompt', 'continuePlan', 'loopPhase'].includes(c.fn))).toHaveLength(0);
  });
  it('the refusal comes before a grant or an idempotency record are looked at, even for the multi-run forms', async () => {
    p.human.approvePlan(p.savePlan(decompose('Fix a bug', facts)).sha, 1);
    mobile = false; unattended = false;
    expect(await refused('plan.continue', { project: 'proj1', maxPhases: 3 })).toBe('mobile-execution-off');
    expect(await refused('plan.loop', { project: 'proj1', phaseId: p.state().plan!.doc.phases[0].id, rounds: 3 })).toBe('mobile-execution-off');
  });
  it('running the check commands of a plan from a phone is execution too, and is refused while it is off (audit 2026-11-19)', async () => {
    p.human.approvePlan(p.savePlan(decompose('Fix a bug', facts)).sha, 1);
    mobile = false;
    const events = p.store.all().length;
    expect(await refused('plan.verify', { project: 'proj1', phaseId: p.state().plan!.doc.phases[0].id })).toBe('mobile-execution-off');
    expect(p.store.all().length).toBe(events);
  });
  it('viewing, stopping a run and stopping a sequence from the phone still work while it is off', async () => {
    mobile = false;
    expect(await refused('project.snapshot', { project: 'proj1' })).toBe('ran');
    expect(await refused('run.stop', { project: 'proj1', runId: 'run_live' })).toBe('ran');
    expect(await refused('plan.continue', { project: 'proj1', stop: true })).toBe('ran');
  });
  it('when allowed, the same actions reach the computer', async () => {
    p.human.approvePlan(p.savePlan(decompose('Fix a bug', facts)).sha, 1);
    mobile = true;
    await run('run.start', { project: 'proj1', prompt: 'Fix it' });
    await run('plan.continue', { project: 'proj1', maxPhases: 1 });
    expect(calls.map((c) => c.fn)).toEqual(expect.arrayContaining(['startPrompt', 'continuePlan']));
  });
  it('an executor whose computer never says (no setting at all) is closed', async () => {
    const bare = makeExecutor({ registry: () => [entry], projectFor: () => ({ entry, p }), isRunning: () => false, stopRun: () => false, recentRuns: () => [], startPhase: () => ({ id: 'x', status: 'r' }), startPrompt: () => ({ id: 'x', status: 'r' }), loopPhase: () => ({ started: true, note: '' }), continuePlan: () => ({ started: true, note: '' }), cancelContinue: () => true, models: async () => [], agents: async () => [], maxUsdPerRun: () => 1, version: 't' });
    await expect(bare('run.start', { project: 'proj1', prompt: 'x' }, ctx)).rejects.toMatchObject({ code: 'mobile-execution-off' });
  });
});

describe('reading', () => {
  it('lists projects by name and status, and never gives out a folder path', async () => {
    const list = await run('projects.list') as any[];
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: 'proj1', name: 'My project', goal: 'Fix a bug' });
    expect(JSON.stringify(list)).not.toContain('secret-folder-name');
    expect(JSON.stringify(await run('project.snapshot', { project: 'proj1' }))).not.toContain('secret-folder-name');
  });

  it('shows the snapshot a phone needs: goal, approvals, evidence, usage and whether the record is intact', async () => {
    hold('push');
    const s = await run('project.snapshot', { project: 'proj1' }) as any;
    expect(s.goal).toMatchObject({ statement: 'Fix a bug' });
    expect(s.approvals[0]).toMatchObject({ kind: 'vcs.push', fromPhone: false });
    expect(s.integrity.ok).toBe(true);
    expect(Date.parse(s.generatedAt)).toBeGreaterThan(0);
    // With a goal, a pending approval and no plan, the phone is told what to do next and why, from the record.
    expect(s.suggestions.map((x: any) => x.kind)).toEqual(['decide-approval', 'draft-plan']);
    expect(s.suggestions.every((x: any) => x.why.length > 10)).toBe(true);
    expect(JSON.stringify(s).length).toBeLessThan(100_000);
  });

  it('reads Markdown and text inside the project, and nothing else', async () => {
    expect((await run('file.read', { project: 'proj1', path: 'README.md' }) as any).content).toContain('hello');
    for (const [path, code] of [['src/code.ts', 'not-markdown'], ['.env', 'not-markdown'], ['GOAL.md', 'protected'], ['../outside.md', 'error:'], ['/etc/hosts.md', 'error:'], ['..\\outside.md', 'error:']] as const) {
      const got = await refused('file.read', { project: 'proj1', path });
      expect(got.startsWith(code), `${path} -> ${got}`).toBe(true);
    }
  });

  it('a protected file is not shown under another spelling of its name, as a file or as a diff (audit 2026-11-19)', async () => {
    for (const path of ['./GOAL.md', './/GOAL.md', 'src/../GOAL.md', '.\\GOAL.md', 'GOAL.md.', 'GOAL.md::$DATA']) {
      const got = await refused('file.read', { project: 'proj1', path });
      expect(/^(protected|error:|not-markdown)/.test(got), `${path} -> ${got}`).toBe(true);
      expect(got).not.toContain('private goal text');
    }
    // A diff carries both versions of a file. An unknown worktree is refused anyway; a protected path is refused before the worktree is even looked up.
    for (const path of ['.env', './.env', 'GOAL.md', '.claude/settings.local.json']) {
      const got = await refused('diff.read', { project: 'proj1', worktree: 'wt_000000000000', path });
      expect(got.startsWith('protected') || got.startsWith('error:'), `${path} -> ${got}`).toBe(true);
      expect(got).not.toContain('TOKEN=abc');
    }
  });

  it('models.list and agents.list are reads: they answer from what this computer reports, start nothing and give out no folder path (audit 2026-11-19)', async () => {
    mobile = false; // reads must work while starting an agent from a phone is off
    const models = await run('models.list');
    const agents = await run('agents.list', { project: 'proj1' }) as any;
    expect(Array.isArray(models)).toBe(true);
    expect(Array.isArray(agents.agents)).toBe(true);
    expect(JSON.stringify([models, agents])).not.toContain('secret-folder-name');
    expect(calls.filter((c) => /^start|continuePlan|loopPhase/.test(c.fn))).toEqual([]);
  });

  it('cuts a very large file instead of sending it all', async () => {
    const f = await run('file.read', { project: 'proj1', path: 'big.md' }) as any;
    expect(f.truncated).toBe(true);
    expect(f.content.length).toBeLessThan(101_000);
  });
});

describe('lists', () => {
  it('lists Markdown and text only, skipping hidden, dependency and protected files, with no paths above the project', async () => {
    mkdirSync(join(root, 'docs'), { recursive: true }); mkdirSync(join(root, 'node_modules', 'x'), { recursive: true }); mkdirSync(join(root, '.git'), { recursive: true });
    writeFileSync(join(root, 'docs', 'guide.md'), 'g'); writeFileSync(join(root, 'node_modules', 'x', 'r.md'), 'n'); writeFileSync(join(root, '.git', 'notes.md'), 'h');
    const list = (await run('files.list', { project: 'proj1' }) as any).files.map((f: any) => f.path);
    expect(list).toContain('README.md');
    expect(list).toContain('docs/guide.md');
    for (const never of ['src/code.ts', '.env', 'GOAL.md', 'node_modules/x/r.md', '.git/notes.md']) expect(list, never).not.toContain(never);
    expect(JSON.stringify(list)).not.toContain('secret-folder-name');
  });
  it('lists handoffs, newest first', async () => {
    const a = await run('handoff.create', { project: 'proj1', from: 'claude-code', to: 'codex' }) as any;
    const got = await run('handoffs.list', { project: 'proj1' }) as any;
    expect(got.handoffs[0].id).toBe(a.id);
  });
});

describe('what is refused', () => {
  it('an unregistered project, an unknown action, an extra parameter and a malformed one', async () => {
    p.close();
    exec = makeExecutor({ registry: () => [entry], projectFor: () => ({ entry, p: new Project(root) }), isRunning: () => false, stopRun: () => false, recentRuns: () => [], startPhase: () => ({ id: '', status: '' }), startPrompt: () => ({ id: '', status: '' }), continuePlan: () => ({ started: false, note: '' }), loopPhase: () => ({ started: false, note: '' }), cancelContinue: () => false, models: async () => [], agents: async () => [], maxUsdPerRun: () => 1, allowMobileExecution: () => true, version: 't' });
    expect(await refused('project.snapshot', { project: 'someone-elses' })).toBe('no-project');
    expect(await refused('shell.exec', { project: 'proj1', cmd: 'ls' })).toBe('unknown-action');
    expect(await refused('project.snapshot', { project: 'proj1', also: 'this' })).toBe('bad-request');
    expect(await refused('run.stop', { project: 'proj1', runId: '../../x' })).toBe('bad-request');
    p = new Project(root);
  });

  it('a prompt that starts with a hyphen, or is empty or huge', async () => {
    for (const prompt of ['--dangerously-skip-permissions', '', 'x'.repeat(5000)]) expect(await refused('run.start', { project: 'proj1', prompt }), prompt.slice(0, 20)).toBe('bad-request');
    expect(calls.filter((c) => c.fn.startsWith('start'))).toEqual([]);
  });
});

describe('starting and stopping', () => {
  it('a free prompt is capped by what the desktop allowed, and never above five dollars', async () => {
    await run('run.start', { project: 'proj1', prompt: 'Look at the parser' });
    expect((calls.at(-1)!.args[2] as any).maxUsd).toBe(1);
    maxUsd = 1000;
    await run('run.start', { project: 'proj1', prompt: 'Look at the parser' });
    expect((calls.at(-1)!.args[2] as any).maxUsd).toBe(5);
    expect(calls.at(-1)!.args[3]).toBe('phone:AAAA-BBBB');
  });

  it('a phase start goes through the plan\'s own start rules, and records that a phone asked', async () => {
    await run('run.start', { project: 'proj1', prompt: 'go', phaseId: 'implement-3', extra: 'be careful' });
    expect(calls.at(-1)).toMatchObject({ fn: 'startPhase', args: [entry, p, 'implement-3', 'be careful', 'phone:AAAA-BBBB'] });
  });

  it('an asynchronous stop that succeeds is reported as stopped, and one that fails is refused with its reason, never as stopped', async () => {
    const ex = makeExecutor({
      registry: () => [entry], projectFor: () => ({ entry, p }), isRunning: () => false,
      stopRun: async (_p, id) => { if (id === 'run_stuck') throw new Refusal('stop-failed', 'The agent did not exit after a stop and a forced kill, so it may still be running.'); return id === 'run_live'; },
      recentRuns: () => [], startPhase: () => ({ id: 'x', status: 'running' }) as never, startPrompt: () => ({ id: 'x', status: 'running' }) as never,
      continuePlan: () => ({ started: true, note: 'x' }) as never, loopPhase: () => ({ started: true, note: 'x' }) as never, cancelContinue: () => true, models: async () => [], agents: async () => [], maxUsdPerRun: () => 1, allowMobileExecution: () => true, version: 'test',
    } satisfies ExecDeps);
    const ctx = { device: { fingerprint: 'AAAA-BBBB' } } as never;
    expect(await ex('run.stop', { project: 'proj1', runId: 'run_live' }, ctx)).toEqual({ stopped: true });
    await expect(ex('run.stop', { project: 'proj1', runId: 'run_gone' }, ctx)).rejects.toMatchObject({ code: 'no-run' });
    await expect(ex('run.stop', { project: 'proj1', runId: 'run_stuck' }, ctx)).rejects.toMatchObject({ code: 'stop-failed', message: expect.stringMatching(/may still be running/) });
  });

  it('stopping a run that is not running here is said plainly', async () => {
    expect(await run('run.stop', { project: 'proj1', runId: 'run_live' })).toEqual({ stopped: true });
    expect(await refused('run.stop', { project: 'proj1', runId: 'run_gone' })).toBe('no-run');
  });

  it('pausing a phase changes only its state, keeps the approval, and bounded continuation is passed on with its limit', async () => {
    const d = p.savePlan(decompose('Fix a bug', facts));
    p.human.approvePlan(d.sha, d.version);
    const first = p.state().plan!.doc.phases[0].id;
    await run('plan.state', { project: 'proj1', phaseId: first, state: 'paused' });
    expect(p.state().plan!.doc.phases[0].state).toBe('paused');
    expect(p.state().plan!.approvedSha).toBe(p.state().plan!.sha);
    expect(await refused('plan.state', { project: 'proj1', phaseId: 'nope', state: 'paused' })).toBe('no-phase');
    expect(await refused('plan.continue', { project: 'proj1', maxPhases: 50 })).toBe('bad-request');
    unattended = true;
    await run('plan.continue', { project: 'proj1', maxPhases: 2 });
    expect(calls.at(-1)!.args[2]).toBe(2);
  });

  it('with unattended runs off (the default), several phases or rounds in a row are refused from the phone, and one is not', async () => {
    p.human.approvePlan(p.savePlan(decompose('Fix a bug', facts)).sha, 1);
    const first = p.state().plan!.doc.phases[0].id;
    expect(await refused('plan.continue', { project: 'proj1', maxPhases: 2 })).toBe('unattended-off');
    expect(await refused('plan.loop', { project: 'proj1', phaseId: first, rounds: 3 })).toBe('unattended-off');
    expect(calls.filter((c) => c.fn === 'continuePlan' || c.fn === 'loopPhase')).toHaveLength(0);
    await run('plan.continue', { project: 'proj1', maxPhases: 1 });
    await run('plan.loop', { project: 'proj1', phaseId: first, rounds: 1 });
    expect(calls.filter((c) => c.fn === 'continuePlan' || c.fn === 'loopPhase')).toHaveLength(2);
    unattended = true;
    await run('plan.loop', { project: 'proj1', phaseId: first, rounds: 3 });
    expect(calls.at(-1)!.fn).toBe('loopPhase');
  });

  it('checks run only for a phase that has a command and an approved plan', async () => {
    const d = p.savePlan(decompose('Fix a bug', facts));
    expect(await refused('plan.verify', { project: 'proj1', phaseId: p.state().plan!.doc.phases[0].id })).toBe('no-checks');
    p.human.approvePlan(d.sha, d.version);
    expect(await refused('plan.verify', { project: 'proj1', phaseId: p.state().plan!.doc.phases[0].id })).toBe('no-checks');
  });
});

describe('approvals from a phone', () => {
  it('can always be refused from the phone, and the record says a phone did it', async () => {
    const a = hold('push');
    expect(await run('approval.decide', { project: 'proj1', id: a.id, decision: 'deny', note: 'no' })).toEqual({ decision: 'denied' });
    const after = p.state().approvals.get(a.id)!;
    expect(after.status).toBe('denied');
    expect(JSON.stringify(after)).toContain('remote-device:AAAA-BBBB');
  });

  it('cannot approve a push, a deploy or anything else that leaves the machine: it waits for the desktop', async () => {
    const a = hold('push');
    expect(await refused('approval.decide', { project: 'proj1', id: a.id, decision: 'approve' })).toBe('needs-desktop');
    expect(p.state().approvals.get(a.id)!.status).toBe('pending');
    expect(pending()).toHaveLength(1);
  });

  it('may approve a file write outside the goal\'s scope, once, for ten minutes, and says so', async () => {
    const a = hold('outside');
    expect(a.effect.kind).toBe('fs.write');
    expect(await run('approval.decide', { project: 'proj1', id: a.id, decision: 'approve' })).toEqual({ decision: 'approved', expiresInMinutes: 10, uses: 1 });
    const done = p.state().approvals.get(a.id)!;
    expect(done.status).toBe('granted');
    expect(JSON.stringify(done)).toContain('remote-device:AAAA-BBBB');
  });

  it('cannot approve a write to a protected file or outside the project: it waits for the desktop, and the snapshot does not offer it to the phone', async () => {
    for (const target of ['.claude/settings.json', '.env', '../outside-the-project.txt']) {
      p.preAction({ runtime: 'claude-code', tool: 'Write', effects: [{ kind: 'fs.write', target }], opaque: false, coverage: 'enforced', rawInput: 'write' });
      const a = pending().at(-1)!;
      expect(a.effect.kind, target).toBe('fs.write');
      expect(await refused('approval.decide', { project: 'proj1', id: a.id, decision: 'approve' }), target).toBe('needs-desktop');
      expect(p.state().approvals.get(a.id)!.status, target).toBe('pending');
      const offered = ((await run('project.snapshot', { project: 'proj1' })) as any).approvals.find((x: any) => x.id === a.id);
      expect(offered.fromPhone, target).toBe(false);
      // Declining it from the phone is still allowed: that only ever does less.
      expect(await run('approval.decide', { project: 'proj1', id: a.id, decision: 'deny' })).toEqual({ decision: 'denied' });
    }
  });

  it('cannot decide something already decided, or something that does not exist', async () => {
    const a = hold('push');
    await run('approval.decide', { project: 'proj1', id: a.id, decision: 'deny' });
    expect(await refused('approval.decide', { project: 'proj1', id: a.id, decision: 'approve' })).toBe('not-pending');
    expect(await refused('approval.decide', { project: 'proj1', id: 'apr_nope', decision: 'deny' })).toBe('not-pending');
  });

  it('a handoff carries no approval, so accepting one from a phone cannot grant any', async () => {
    const held = hold('push');
    const made = await run('handoff.create', { project: 'proj1', from: 'claude-code', to: 'codex' }) as any;
    const got = await run('handoff.accept', { project: 'proj1', id: made.id, to: 'codex' }) as any;
    expect(got.accepted).toBe(true);
    expect(p.state().approvals.get(held.id)!.status).toBe('pending');
    expect([...p.state().approvals.values()].filter((x) => x.status === 'granted')).toEqual([]);
  });
});

describe('the snapshot', () => {
  it('stays small even with a great deal going on', async () => {
    for (let i = 0; i < 30; i++) p.recordUsage({ runtime: 'claude-code', model: 'm', source: 'provider-reported', sessionId: `s${i}`, inputTokens: 10, outputTokens: 10 });
    const s = snapshotOf(entry, p, { isRunning: () => false, recentRuns: () => Array.from({ length: 10 }, (_, i) => ({ id: `run_${i}`, status: 'finished', started: i, events: Array.from({ length: 50 }, (_, j) => 'line '.repeat(200) + j) })) });
    expect(JSON.stringify(s).length).toBeLessThan(100_000);
    expect(s.runs).toHaveLength(4);
    expect(s.runs[0]!.tail).toHaveLength(12);
  });
});

describe('the queue, limit times, refine and notifications from a phone', () => {
  const id = `q_${'0'.repeat(32)}`;
  let did: { fn: string; args: unknown[] }[]; let phoneExec: ReturnType<typeof makeExecutor>; let allowed = true; let running = 0;
  const call = async (action: string, params: unknown) => { try { return await phoneExec(action, params, ctx); } catch (e) { return e instanceof Refusal ? e.code : `error:${(e as Error).message}`; } };
  beforeEach(() => {
    did = []; allowed = true; running = 0;
    const rec = (fn: string, ret: unknown) => (...args: unknown[]) => { did.push({ fn, args }); return ret as never; };
    phoneExec = makeExecutor({
      registry: () => [entry], projectFor: () => ({ entry, p }), isRunning: () => false, stopRun: () => false, recentRuns: () => [], startPhase: rec('startPhase', {}), startPrompt: rec('startPrompt', {}),
      continuePlan: rec('continuePlan', {}), loopPhase: rec('loopPhase', {}), cancelContinue: () => false, models: async () => [], agents: async () => [], maxUsdPerRun: () => 1, version: 'test',
      allowMobileExecution: () => allowed, runningCount: () => running,
      limitsView: () => ({ limits: [], queue: [{ id }], autoStart: false }),
      deferred: {
        refine: async (text, runtime) => { did.push({ fn: 'refine', args: [text, runtime] }); return { text, engine: 'local' }; },
        add: rec('add', { id }), cancel: rec('cancel', { id }), start: async (x) => { did.push({ fn: 'start', args: [x] }); return { id: x }; },
        setTime: (runtime) => (runtime === 'claude-code' ? { runtime } : null), pushKey: () => 'KEY', subscribe: rec('subscribe', undefined), unsubscribe: () => true, test: async () => ({ ok: true }),
      },
    } satisfies ExecDeps);
  });

  it('needs the owner to allow phones to start agents for queue.start and an auto-start task, and for nothing else here', async () => {
    allowed = false;
    expect(await call('queue.start', { id })).toBe('mobile-execution-off');
    expect(await call('queue.add', { project: 'proj1', runtime: 'claude-code', prompt: 'Go', autoStart: true })).toBe('mobile-execution-off');
    // A reset time from a phone would set off a waiting auto-start task.
    expect(await call('limits.time', { runtime: 'claude-code', resetsAt: 1 })).toBe('mobile-execution-off');
    expect(did).toEqual([]);
    expect(await call('queue.add', { project: 'proj1', runtime: 'claude-code', prompt: 'Go' })).toEqual({ id });
    expect(await call('queue.cancel', { id })).toEqual({ id });
  });
  it('takes a project id and never a path, and refuses a task id that is not one', async () => {
    expect(await call('queue.add', { project: root, runtime: 'claude-code', prompt: 'Go' })).toMatch(/^(bad-request|no-project)$/);
    expect(await call('queue.add', { project: 'proj1', runtime: 'claude-code', prompt: '--dangerously' })).toBe('bad-request');
    expect(await call('queue.cancel', { id: '../x' })).toBe('bad-request');
    running = 4;
    expect(await call('queue.start', { id })).toBe('busy');
    expect(did).toEqual([]);
  });
  it('puts limits and the queue in the snapshot, and ties a subscription to the asking phone', async () => {
    expect(await call('project.snapshot', { project: 'proj1' })).toMatchObject({ limits: [], queue: [{ id }], autoStart: false });
    expect(await call('push.config', {})).toEqual({ publicKey: 'KEY' });
    const subscription = { endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: 'a', auth: 'b' } };
    expect(await call('push.subscribe', { subscription })).toEqual({ subscribed: true });
    expect(did.at(-1)).toEqual({ fn: 'subscribe', args: ['d1', subscription] });
    expect(await call('push.subscribe', { subscription, did: 'other' })).toBe('bad-request');
    expect(await call('limits.time', { runtime: 'codex', resetsAt: 1 })).toBe('no-limit');
    expect(await call('prompt.refine', { text: 'um go', runtime: 'codex' })).toEqual({ text: 'um go', engine: 'local' });
  });
});
