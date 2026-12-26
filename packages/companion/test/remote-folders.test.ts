// A phone working in folders, from one end to the other: a real companion, real sealed messages over an in-memory channel, real folders, and the
// fake agents the other tests use (a script for Claude, a script that speaks the Agent Client Protocol). No real agent, model or Firebase.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { classifyCommand, isolationViolations, Project } from '@agentontrack/core';
import { createIdentity, newId, open, pairKey, seal, type Envelope } from '@agentontrack/remote';
import { startCompanion, type Companion } from '../src/index.js';
import { fitForPhone, fitsPhone, newRemoteFile, RemoteHost, saveRemote } from '../src/remote-host.js';
import { keepTrying, mostRecent, SNAPSHOT_PROJECTS } from '../src/remote-service.js';
import type { Transport, TransportEvents } from '../src/remote-transport.js';

const CLAUDE = `
const prompt = process.argv[process.argv.indexOf('-p') + 1];
console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'claude-session-0123456789' }));
setTimeout(() => { console.log(JSON.stringify({ type: 'result', subtype: 'success', result: 'ok', session_id: 'claude-session-0123456789' })); }, prompt.includes('slow') ? 60000 : 20);
`;

const ACP = `
import { createInterface } from 'node:readline';
import { appendFileSync } from 'node:fs';
const plan = JSON.parse(process.env.FAKE_PLAN);
const log = (s) => appendFileSync(process.env.FAKE_LOG, s + '\\n');
const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n');
const sid = 'sess-0123456789abcdef';
let n = 900; const waiting = new Map();
const update = (update) => out({ method: 'session/update', params: { sessionId: sid, update } });
const OPTS = [{ optionId: 'yes', name: 'Yes', kind: 'allow_once' }, { optionId: 'no', name: 'No', kind: 'reject_once' }];
const ask = (toolCall) => new Promise((r) => { const id = n++; waiting.set(id, r); out({ id, method: 'session/request_permission', params: { sessionId: sid, toolCall, options: OPTS } }); });
createInterface({ input: process.stdin }).on('line', async (l) => {
  const m = JSON.parse(l);
  if (!m.method) { waiting.get(m.id)?.(m); return; }
  if (m.method === 'initialize') return out({ id: m.id, result: { protocolVersion: 1, agentCapabilities: {}, agentInfo: { name: 'fake', version: '1' } } });
  if (m.method === 'session/new') return out({ id: m.id, result: { sessionId: sid } });
  if (m.method !== 'session/prompt') return m.id === undefined ? undefined : out({ id: m.id, result: {} });
  let i = 0;
  for (const s of plan.steps) {
    const toolCallId = 'c' + i++;
    update({ sessionUpdate: 'tool_call', toolCallId, title: s.path, kind: s.kind, status: 'pending', rawInput: {}, locations: [{ path: s.path }] });
    if (s.ask) {
      const r = await ask({ toolCallId });
      log('answer ' + r.result.outcome.optionId);
      if (r.result.outcome.optionId !== 'yes') { update({ sessionUpdate: 'tool_call_update', toolCallId, status: 'failed' }); continue; }
    }
    update({ sessionUpdate: 'tool_call_update', toolCallId, status: 'in_progress' });
    await new Promise((r) => setTimeout(r, s.wait ?? 20));
    update({ sessionUpdate: 'tool_call_update', toolCallId, status: 'completed' });
  }
  out({ id: m.id, result: { stopReason: 'end_turn' } });
});
`;

class MemoryTransport implements Transport {
  h!: TransportEvents; starts = 0;
  responses = new Map<string, Envelope>(); snapshots = new Map<string, Envelope>();
  constructor(private failures = 0) {}
  async start(h: TransportEvents) { if (this.starts++ < this.failures) throw new Error('no network'); this.h = h; }
  async respond(env: Envelope) { this.responses.set(env.rid, env); }
  async snapshot(id: string, env: Envelope) { this.snapshots.set(id, env); }
  async removeRequest() {}
  async setDeviceStatus() {}
  async heartbeat() {}
  async stop() {}
}

const until = async (what: string, ok: () => unknown) => { for (let i = 0; i < 1500; i++) { if (await ok()) return; await new Promise((r) => setTimeout(r, 10)); } throw new Error(`timed out: ${what}`); };
let dir = ''; let c: Companion | null = null;
afterEach(async () => {
  await c?.close(); c = null;
  delete process.env.AGENTONTRACK_HOME; delete process.env.FAKE_PLAN; delete process.env.FAKE_LOG;
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => { /* temp */ });
});

async function setup(failures = 0) {
  // Next to this file, not in the system temporary folder: that is under AppData (or /var), which the folder rules refuse.
  dir = realpathSync.native(mkdtempSync(join(dirname(fileURLToPath(import.meta.url)), 'tmp-remote-')));
  const home = join(dir, 'home'); const drive = join(dir, 'drive');
  mkdirSync(home); mkdirSync(drive);
  for (const n of ['alpha', '.ssh', 'AppData', 'node_modules']) mkdirSync(join(drive, n));
  writeFileSync(join(drive, 'alpha', 'secret.txt'), 'x');
  writeFileSync(join(dir, 'claude.mjs'), CLAUDE); writeFileSync(join(dir, 'acp.mjs'), ACP);
  writeFileSync(join(home, 'settings.json'), JSON.stringify({ allowMobileExecution: true }));
  process.env.AGENTONTRACK_HOME = home;
  process.env.FAKE_LOG = join(dir, 'log.txt');

  const file = await newRemoteFile('Laptop');
  file.link = { uid: 'u1', firebase: { apiKey: 'k', projectId: 'p' }, computer: { email: 'c@x.invalid', password: 'x' }, linkedAt: 'now' };
  const host = await new RemoteHost(file, async () => null, () => undefined).init();
  const phone = await createIdentity();
  await host.trust('ph1', 'My phone', phone.pub, 'control');
  saveRemote(file);
  const key = await pairKey(phone, host.pub.agree, { uid: 'u1', cid: file.computerId, did: 'ph1' });

  const tr = new MemoryTransport(failures);
  c = await startCompanion({ home, uiDir: join(dir, 'ui'), claudeCommand: [process.execPath, join(dir, 'claude.mjs')], acpCommands: { qwen: [process.execPath, join(dir, 'acp.mjs')] }, codexCommand: [process.execPath, '-e', ''], remote: { transport: () => tr, retryMs: 20, snapshotEveryMs: 200 }, codexApprovalPollMs: 50, codexApprovalWaitMs: 5_000, acpAskGraceMs: 150 });
  await until('the link', () => tr.h);

  let ctr = 0;
  const call = async (action: string, params: unknown = {}): Promise<any> => {
    const rid = newId(); const now = Date.now();
    tr.h.onRequest(await seal({ action, params }, { v: 1, uid: 'u1', cid: file.computerId, did: 'ph1', rid, kind: 'request', ctr: ++ctr, iat: now, exp: now + 120_000 }, key, phone.signing.privateKey));
    await until(action, () => tr.responses.has(rid));
    return open(tr.responses.get(rid)!, { uid: 'u1', cid: file.computerId, did: 'ph1' }, key, host.pub.sign, Date.now());
  };
  const ok = async (action: string, params: unknown = {}) => { const r = await call(action, params); expect(r, `${action}: ${r.message}`).toMatchObject({ ok: true }); return r.result; };

  const origin = c.url.slice(0, -1);
  const paired = await fetch(`${origin}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: c.newPairingCode() }) });
  const headers = { cookie: paired.headers.get('set-cookie')!.split(';')[0]!, 'x-agentontrack-csrf': (await paired.json()).csrf as string, 'content-type': 'application/json' };
  const api = (path: string, body?: unknown) => fetch(`${origin}${path}`, { method: body === undefined ? 'GET' : 'POST', headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const proof = async () => { const ch = await (await api('/api/challenge', {})).json(); return { challengeId: ch.challengeId, confirm: ch.code }; };
  const gitInit = (p: string) => expect(spawnSync('git', ['init', '-q'], { cwd: p }).status).toBe(0);
  return { home, drive, tr, call, ok, api, proof, gitInit };
}

describe('folders and sessions from a phone', () => {
  it('has nothing without a root, then browses, creates, opens, runs two folders at once and keeps them apart', async () => {
    const t = await setup();
    expect(await t.ok('folders.roots')).toEqual({ roots: [] });
    expect(await t.call('folders.list', { root: `root_${'0'.repeat(12)}`, path: [] })).toMatchObject({ ok: false, code: 'folder' });

    // The root is given at the computer, with the confirmation code.
    expect((await t.api('/api/access/roots', { path: t.drive })).status).toBe(403);
    const added = await t.api('/api/access/roots', { path: t.drive, ...(await t.proof()) });
    expect(added.status, await added.clone().text()).toBe(200);
    const { roots } = await t.ok('folders.roots');
    expect(roots).toEqual([{ id: (await added.json()).id, label: 'drive' }]);
    const root = roots[0].id as string;

    expect(await t.ok('folders.list', { root, path: [] })).toEqual({ folders: [{ name: 'alpha' }], more: false });
    expect(await t.call('folders.list', { root, path: ['.ssh'] })).toMatchObject({ ok: false, code: 'folder' });
    expect(await t.call('folders.list', { root, path: ['..'] })).toMatchObject({ ok: false, code: 'folder' });
    expect(await t.ok('folders.create', { root, path: [], name: 'beta' })).toEqual({ folder: 'beta' });
    const alphaDir = join(t.drive, 'alpha'); const betaDir = join(t.drive, 'beta');
    t.gitInit(alphaDir); t.gitInit(betaDir);
    const alpha = (await t.ok('folders.open', { root, path: ['alpha'] })).project as string;
    const beta = (await t.ok('folders.open', { root, path: ['beta'] })).project as string;

    // Nothing inside a project, or around one, becomes a project, from the phone or the desktop.
    await t.ok('folders.create', { root, path: ['alpha'], name: 'inner' });
    expect(await t.call('folders.open', { root, path: ['alpha', 'inner'] })).toMatchObject({ ok: false, message: expect.stringContaining('inside a project') });
    expect(await t.call('folders.open', { root, path: [] })).toMatchObject({ ok: false, message: expect.stringContaining('contains a project') });
    expect((await t.api('/api/projects', { path: join(alphaDir, 'inner') })).status).toBe(409);
    expect((await t.ok('folders.list', { root, path: [] })).folders).toEqual([{ name: 'alpha', project: alpha }, { name: 'beta', project: beta }]);
    expect(JSON.stringify(await t.ok('projects.list'))).not.toContain('tmp-remote-');

    // Nothing is connected yet; the phone is told it can start, and the first start connects.
    expect(existsSync(join(alphaDir, '.claude', 'settings.local.json'))).toBe(false);
    const agents = (await t.ok('agents.list', { project: alpha })).agents as any[];
    for (const id of ['claude-code', 'qwen']) expect(agents.find((a) => a.id === id)).toMatchObject({ canStart: true, connectsOnStart: true });
    expect(await t.ok('goal.set', { project: alpha, statement: 'Tidy the notes' })).toEqual({ version: 1 });

    process.env.FAKE_PLAN = JSON.stringify({ steps: [{ kind: 'read', path: join(alphaDir, 'secret.txt'), ask: true }, { kind: 'read', path: join(betaDir, 'own.txt'), wait: 60_000 }] });
    const session = (project: string, agent: string, key: string) => ({ v: 1, idemKey: key.repeat(22), project, agent, prompt: 'go slow' });
    const first = await t.ok('session.new', session(alpha, 'claude-code', 'a'));
    expect(readFileSync(join(alphaDir, '.claude', 'settings.local.json'), 'utf8')).toContain('"matcher": ".*"');
    const second = await t.ok('session.new', session(beta, 'qwen', 'b'));
    expect(second.notice).toEqual(expect.any(String));

    const running = (await t.ok('sessions.running')).sessions as any[];
    expect(running.map((r) => [r.project.id, r.agent, r.status]).sort()).toEqual([[alpha, 'claude-code', 'running'], [beta, 'qwen', 'running']].sort());

    // The agent in beta asked to read a file of alpha, and was refused with nothing to approve.
    await until('the refusal', () => existsSync(process.env.FAKE_LOG!) && readFileSync(process.env.FAKE_LOG!, 'utf8').includes('answer no'));

    // The number set at the computer holds for the phone too. Raising it needs a person; lowering it does not.
    expect((await t.api('/api/access/max-runs', { maxRuns: 2 })).status).toBe(200);
    expect((await t.api('/api/access/max-runs', { maxRuns: 9 })).status).toBe(403);
    expect(await t.call('session.new', session(alpha, 'claude-code', 'c'))).toMatchObject({ ok: false, code: 'busy' });

    expect(await t.ok('run.stop', { project: alpha, runId: first.runId })).toEqual({ stopped: true });
    expect(((await t.ok('sessions.running')).sessions as any[]).map((r) => r.runId)).toEqual([second.runId]);
    await until('snapshots', () => t.tr.snapshots.size >= 3);

    // Isolation is cleared at the computer only, and only by a person.
    expect((await t.api('/api/projects/isolated', { id: alpha, isolated: false })).status).toBe(403);
    expect((await t.api('/api/projects/isolated', { id: alpha, isolated: false, ...(await t.proof()) })).status).toBe(200);
    expect(readFileSync(join(alphaDir, '.claude', 'settings.local.json'), 'utf8')).not.toContain('"matcher": ".*"');
  }, 120_000);

  it('keeps trying to link until the network is there', async () => {
    const t = await setup(3);
    expect(t.tr.starts).toBe(4);
    expect(await t.ok('folders.roots')).toEqual({ roots: [] });
  });
});

describe('a project folder with a space in its name', () => {
  it('is not mistaken for another place when a title names a file in it, and a neighbour still is', () => {
    dir = realpathSync.native(mkdtempSync(join(dirname(fileURLToPath(import.meta.url)), 'tmp-remote-')));
    const root = join(dir, 'my project'); mkdirSync(root); mkdirSync(join(dir, 'my project two'));
    const judge = (path: string) => isolationViolations([root], { runtime: 'qwen', tool: 'acp:read', rawInput: { name: '', title: path, kind: 'read', input: {}, paths: [path] }, effects: [{ kind: 'fs.read', target: path }], cwd: root });
    expect(judge(join(root, 'a.txt'))).toEqual([]);
    expect(judge(join(dir, 'my project two', 'a.txt'))).not.toEqual([]);
    expect(judge(`${root}/../my project two/a.txt`)).not.toEqual([]);
  });
});

describe('what a phone may start, and what it may not undo', () => {
  async function opened(name: string) {
    const t = await setup();
    const root = (await (await t.api('/api/access/roots', { path: t.drive, ...(await t.proof()) })).json()).id as string;
    await t.ok('folders.create', { root, path: [], name });
    const at = join(t.drive, name); t.gitInit(at);
    const project = (await t.ok('folders.open', { root, path: [name] })).project as string;
    const agent = async (id: string) => ((await t.ok('agents.list', { project })).agents as any[]).find((a) => a.id === id);
    const desktop = async (id: string, verb: 'connect' | 'disconnect') => { const r = await t.api(`/api/agents/${id}/${verb}?project=${project}`, await t.proof()); expect(r.status, await r.clone().text()).toBe(200); };
    return { ...t, at, project, agent, desktop };
  }
  const key = (c: string) => c.repeat(22);

  it('gives the work a goal and a task, so what needs approval can be approved, and replaces neither', async () => {
    const t = await opened('gamma');
    process.env.FAKE_PLAN = JSON.stringify({ steps: [] });
    // Connected by being sent to, through the project page's own action.
    const run = await t.ok('run.start', { project: t.project, agent: 'qwen', prompt: 'publish the notes' });
    expect(run).toMatchObject({ status: 'running', notice: expect.stringContaining('dollar limit') });
    const read = () => { const p = new Project(t.at); try { const s = p.state(); return { goal: s.goal?.statement, task: s.activeTaskId, tasks: s.tasks.size }; } finally { p.close(); } };
    const first = read();
    expect(first).toMatchObject({ goal: 'publish the notes', task: expect.any(String), tasks: 1 });
    const p = new Project(t.at);
    try {
      const push = classifyCommand('git push origin main');
      p.preAction({ runtime: 'qwen', tool: 'Bash', effects: push.effects, opaque: false, coverage: 'enforced', rawInput: { command: 'git push origin main' }, cwd: t.at });
      expect([...p.state().approvals.values()].filter((a) => a.status === 'pending')).toHaveLength(1);
    } finally { p.close(); }
    await until('the run to end', async () => !((await t.ok('sessions.running')).sessions as any[]).length);
    await t.ok('session.new', { v: 1, idemKey: key('d'), project: t.project, agent: 'qwen', model: 'qwen/some-model', prompt: 'something else' });
    expect(read()).toEqual(first);
  }, 120_000);

  it('leaves an agent disconnected at the computer disconnected, and says what Codex does not check', async () => {
    const t = await opened('delta');
    expect((await t.agent('codex')).notice).toContain('/hooks');
    await t.desktop('claude-code', 'connect');
    await t.desktop('claude-code', 'disconnect');
    expect((await t.agent('claude-code')).connectsOnStart).toBeUndefined();
    expect(await t.call('session.new', { v: 1, idemKey: key('e'), project: t.project, agent: 'claude-code', prompt: 'go' })).toMatchObject({ ok: false, code: 'agent-unavailable' });
    expect(existsSync(join(t.at, '.claude', 'settings.local.json')) && readFileSync(join(t.at, '.claude', 'settings.local.json'), 'utf8').includes('hook claude-code')).toBe(false);
  }, 120_000);

  it('replaces only a goal that a phone set', async () => {
    const t = await opened('epsilon');
    // A queued task connects its agent too.
    const queued = await t.ok('queue.add', { project: t.project, runtime: 'claude-code', prompt: 'later' });
    expect(await t.ok('queue.start', { id: queued.id })).toMatchObject({ state: 'started' });
    await until('the queued run to end', async () => !((await t.ok('sessions.running')).sessions as any[]).length);
    const q = new Project(t.at);
    try { q.human.setGoal({ statement: 'Cleared for the next part' }); } finally { q.close(); }
    expect(await t.call('goal.set', { project: t.project, statement: 'x' })).toMatchObject({ code: 'needs-desktop' });
    const r = new Project(t.at);
    try { r.store.append({ type: 'remote.goal.set', actor: { kind: 'system' }, payload: {} }); } finally { r.close(); }
    await t.ok('goal.set', { project: t.project, statement: 'From the phone' });
    expect(await t.ok('goal.set', { project: t.project, statement: 'Again from the phone' })).toMatchObject({ version: expect.any(Number) });
    const p = new Project(t.at);
    try { p.human.setGoal({ statement: 'Written at the computer' }); } finally { p.close(); }
    expect(await t.call('goal.set', { project: t.project, statement: 'Over it' })).toMatchObject({ ok: false, code: 'needs-desktop' });
  }, 120_000);
});

describe('what goes out to a phone', () => {
  it('publishes the most recently used projects only', () => {
    const all = Array.from({ length: 20 }, (_, i) => i);
    expect(mostRecent(all, (n) => n)).toEqual(all.slice(-SNAPSHOT_PROJECTS).reverse());
  });

  it('trims a snapshot or a list that is too large, and says so', () => {
    const big = 'x'.repeat(60_000);
    const snap = fitForPhone({ project: { id: 'p' }, goal: null, suggestions: [big], receipts: [big], runs: [big], plan: null }) as any;
    expect(fitsPhone(snap)).toBe(true);
    expect(snap).toMatchObject({ project: { id: 'p' }, trimmed: ['suggestions'] });
    const list = fitForPhone({ items: Array.from({ length: 100 }, () => ({ goal: 'y'.repeat(2000) })) }) as any;
    expect(fitsPhone(list)).toBe(true);
    expect(list.items.length + list.omitted).toBe(100);
    expect(fitForPhone({ project: { id: 'p' }, goal: 'z'.repeat(200_000) })).toMatchObject({ error: expect.any(String) });
  });

  it('stops trying when told to', async () => {
    let tries = 0;
    const end = keepTrying(async () => { tries++; throw new Error('no'); }, { firstMs: 5, maxMs: 10 });
    await until('some tries', () => tries >= 3);
    end();
    const at = tries;
    await new Promise((r) => setTimeout(r, 80));
    expect(tries).toBe(at);
  });
});
