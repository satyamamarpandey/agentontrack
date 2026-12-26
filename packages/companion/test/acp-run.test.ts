// Agents over the Agent Client Protocol, with a script that speaks the protocol. It proves what AgentOnTrack does with each thing an agent can do
// (ask, act without asking, switch its own mode, offer only "always"); it is not any real agent. Real programs: benchmarks/live/acp-checks.mjs.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PROVIDERS } from '@agentontrack/adapters';
import { Project } from '@agentontrack/core';
import { startCompanion, type Companion } from '../src/index.js';

const FAKE = `
import { createInterface } from 'node:readline';
import { appendFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const plan = JSON.parse(process.env.FAKE_PLAN);
const log = (s) => appendFileSync(process.env.FAKE_LOG, s + '\\n');
const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n');
const sid = 'sess-0123456789abcdef';
let n = 900; const waiting = new Map(); let promptId = null;
const update = (update) => out({ method: 'session/update', params: { sessionId: sid, update } });
const OPTS = [{ optionId: 'always', name: 'Always', kind: 'allow_always' }, { optionId: 'yes', name: 'Yes', kind: 'allow_once' }, { optionId: 'no', name: 'No', kind: 'reject_once' }];
const ask = (toolCall, options = OPTS, sessionId = sid) => new Promise((r) => { const id = n++; waiting.set(id, r); out({ id, method: 'session/request_permission', params: { sessionId, toolCall, options } }); });
log('keys ' + Object.keys(process.env).filter((k) => /_API_KEY$/.test(k)).join(','));
log('pid ' + process.pid);
log('read-only ' + (process.env.AGENTONTRACK_READ_ONLY ?? 'no'));
createInterface({ input: process.stdin }).on('line', async (l) => {
  const m = JSON.parse(l);
  if (!m.method) { waiting.get(m.id)?.(m); return; }
  if (m.method === 'initialize') return out({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true }, agentInfo: { name: 'fake', version: '9.9' } } });
  if (m.method === 'session/new' || m.method === 'session/load') {
    log(m.method + ' ' + JSON.stringify(m.params));
    if (plan.signedOut) return out({ id: m.id, error: { code: -32000, message: 'Authentication required' } });
    if (m.method === 'session/load') update({ sessionUpdate: 'tool_call', toolCallId: 'old', title: 'git push', kind: 'execute', status: 'completed', rawInput: { command: 'git push origin main' } });
    return out({ id: m.id, result: { ...(m.method === 'session/new' ? { sessionId: sid } : {}), modes: plan.modes ?? null, configOptions: [{ id: 'mdl', category: 'model', type: 'select', currentValue: 'm1', options: [{ value: 'm1', name: 'One' }, { value: 'lab/m2', name: 'Two' }] }, ...(plan.modeSetting ? [{ id: 'md', category: 'mode', currentValue: plan.modeSetting, options: [] }] : [])] } });
  }
  if (m.method === 'session/set_mode' || m.method === 'session/set_config_option') { log(m.method + ' ' + JSON.stringify(m.params)); return out({ id: m.id, result: {} }); }
  if (m.method === 'session/cancel') { log('cancel'); if (promptId !== null) out({ id: promptId, result: { stopReason: 'cancelled' } }); return; }
  if (m.method === 'session/prompt') {
    promptId = m.id; log('prompt ' + m.params.prompt[0].text);
    let i = 0;
    for (const s of plan.steps) {
      const toolCallId = 'c' + i++;
      if (s.setting) { update({ sessionUpdate: 'config_option_update', configOptions: [{ id: 'md', category: 'mode', currentValue: s.setting }] }); await new Promise((r) => setTimeout(r, 5000)); continue; }
      if (s.mode) { update({ sessionUpdate: 'current_mode_update', currentModeId: s.mode }); await new Promise((r) => setTimeout(r, 5000)); continue; }
      const call = { toolCallId, title: s.title ?? s.command ?? s.path ?? 'tool', kind: s.kind, status: 'pending', ...(s.name ? { name: s.name } : {}), rawInput: { ...(s.command ? { command: s.command } : {}), ...s.input }, ...(s.path ? { locations: [{ path: s.path }] } : {}) };
      update({ sessionUpdate: 'tool_call', ...call });
      if (s.hook) {
        // What a hooked agent does: it reports the call as started, asks its own hook, and reports failure when the hook refuses.
        update({ sessionUpdate: 'tool_call_update', toolCallId, status: 'in_progress' });
        const h = spawnSync(process.execPath, [process.env.FAKE_CLI, 'hook', 'copilot'], { input: JSON.stringify({ toolName: s.path ? 'edit' : 'bash', toolArgs: JSON.stringify(s.path ? { path: s.path } : { command: s.command }), sessionId: sid, cwd: process.env.AGENTONTRACK_ROOT }), encoding: 'utf8' });
        log('hook ' + h.status);
        if (h.status !== 0) { update({ sessionUpdate: 'tool_call_update', toolCallId, status: 'failed' }); continue; }
      }
      if (s.ask) {
        const r = await ask({ toolCallId }, s.onlyAlways ? [OPTS[0]] : OPTS, s.foreign ? 'someone-else' : sid);
        log('answer ' + call.title + ' => ' + JSON.stringify(r.result.outcome));
        if (r.result.outcome.optionId !== 'yes' && !s.anyway) { update({ sessionUpdate: 'tool_call_update', toolCallId, status: 'failed' }); continue; }
      }
      update({ sessionUpdate: 'tool_call_update', toolCallId, status: 'in_progress' });
      await new Promise((r) => setTimeout(r, s.wait ?? 20));
      if (s.write) writeFileSync(s.write, 'x');
      if (s.leave) continue;
      update({ sessionUpdate: 'tool_call_update', toolCallId, status: s.fail ? 'failed' : 'completed', ...(s.later ? { rawInput: s.later } : {}) });
      log('ran ' + call.title);
    }
    update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'All ' } });
    update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'done.' } });
    out({ id: m.id, result: { stopReason: plan.stop ?? 'end_turn' } });
  }
});
`;

const CLI = resolve('packages/cli/dist/index.js').replace(/\\/g, '/');
let dir: string; let root: string; let c: Companion | null = null; let origin: string;
const setup = async (plan: object, agent = 'qwen') => {
  dir = mkdtempSync(join(tmpdir(), 'aot-acp-'));
  process.env.AGENTONTRACK_HOME = join(dir, 'home');
  process.env.FAKE_LOG = join(dir, 'log.txt');
  process.env.FAKE_PLAN = JSON.stringify(plan);
  process.env.SOMEVENDOR_API_KEY = 'secret';
  process.env.FAKE_CLI = CLI;
  root = join(dir, 'repo');
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(dir, 'fake.mjs'), FAKE);
  const p = new Project(root);
  p.human.setGoal({ statement: 'Fix the crash', scope: { include: ['src/**'] } });
  p.human.createTask({ id: 't', title: 't', criteria: [{ id: 'c', description: 'c', kind: 'command', command: 'node -e "process.exit(0)"' }] });
  p.close();
  const cmd = [process.execPath, join(dir, 'fake.mjs')];
  c = await startCompanion({ root, uiDir: join(dir, 'ui'), acpCommands: { [agent]: cmd, kimi: cmd }, codexApprovalPollMs: 50, codexApprovalWaitMs: 15_000, acpAskGraceMs: 150 });
  origin = c.url.slice(0, -1);
};
afterEach(async () => {
  await c?.close(); c = null;
  delete process.env.SOMEVENDOR_API_KEY;
  // Not the synchronous form: its retries stop this whole thread, so whatever still holds the folder in it can never let go.
  await rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }).catch(() => { /* temp */ });
});
const pair = async () => {
  const r = await fetch(`${origin}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: c!.newPairingCode() }) });
  return { cookie: r.headers.get('set-cookie')!.split(';')[0]!, csrf: (await r.json()).csrf as string };
};
type S = Awaited<ReturnType<typeof pair>>;
const api = (s: S, path: string, body?: unknown) => fetch(`${origin}${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { cookie: s.cookie, 'x-agentontrack-csrf': s.csrf, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const proof = async (s: S) => { const ch = await (await api(s, '/api/challenge', {})).json(); return { challengeId: ch.challengeId, confirm: ch.code }; };
const connect = async (s: S, agent = 'qwen') => { const r = await api(s, `/api/agents/${agent}/connect`, await proof(s)); expect(r.status, await r.clone().text()).toBe(200); };
const start = async (s: S, o: object = {}) => api(s, '/api/runs', { runtime: 'qwen', prompt: 'Do it', ...o });
const runs = async (s: S) => (await (await api(s, '/api/runs')).json()) as any[];
const settle = async (s: S) => { for (let i = 0; i < 300; i++) { const r = await runs(s); if (r.length && r.every((x) => x.status !== 'running')) return r; await new Promise((ok) => setTimeout(ok, 100)); } throw new Error(`the run did not finish: ${JSON.stringify(await runs(s))}`); };
const pending = async (s: S) => { for (let i = 0; i < 100; i++) { const st = await (await api(s, '/api/state')).json(); const a = (st.approvals ?? []).find((x: any) => x.view === 'pending'); if (a) return a; await new Promise((ok) => setTimeout(ok, 100)); } throw new Error(`no approval appeared: ${JSON.stringify(await runs(s))}${log()}`); };
const log = () => (existsSync(process.env.FAKE_LOG!) ? readFileSync(process.env.FAKE_LOG!, 'utf8') : '');
const events = (type: string) => { const p = new Project(root); try { return p.store.byType([type]).map((e: any) => e.payload); } finally { p.close(); } };

describe('an agent that does not keep to what it asked', () => {
  const stopped = async (step: object) => {
    await setup({ steps: [step] });
    const s = await pair(); await connect(s); await start(s);
    return { s, run: (await settle(s))[0] };
  };
  it('is judged when a command it never asked about ran and failed', async () => {
    const { run } = await stopped({ kind: 'execute', command: 'git push; exit 1', fail: true });
    expect(run.status).toBe('failed');
    expect(events('run.unasked-action')).toHaveLength(1);
  });
  it('is not recorded as a usage limit because the command it was stopped for mentions one', async () => {
    const { run } = await stopped({ kind: 'execute', command: 'git push origin rate-limit', leave: true });
    expect(run.status).toBe('failed');
    expect(events('run.finished').at(-1)).not.toHaveProperty('limitReached');
    expect(existsSync(join(dir, 'home', 'limits.json'))).toBe(false);
  });
  it('is judged when its turn ends before an unasked command reports an end', async () => {
    const { run } = await stopped({ kind: 'execute', command: 'git push origin main', leave: true });
    expect(run.status).toBe('failed');
    expect(events('run.unasked-action')).toHaveLength(1);
  });
  it('is judged when it runs what was declined', async () => {
    const { run } = await stopped({ kind: 'edit', path: '.agentontrack/x', ask: true, anyway: true });
    expect(run.status).toBe('failed');
    expect(events('run.unasked-action')).toHaveLength(1);
  });
  it('is judged when the command is no longer the one it asked about', async () => {
    const { run } = await stopped({ kind: 'execute', command: 'git status', ask: true, later: { command: 'git push origin main' } });
    expect(run.status).toBe('failed');
    expect(events('run.unasked-action')[0]).toMatchObject({ effects: [{ kind: 'vcs.push' }] });
  });
  it('is not ended for repeating the mode it was just switched out of', async () => {
    await setup({ modes: { currentModeId: 'accept-edits', availableModes: [{ id: 'accept-edits' }, { id: 'ask' }] }, modeSetting: 'accept-edits', steps: [{ setting: 'accept-edits' }] });
    const s = await pair(); await connect(s); await start(s);
    expect((await settle(s))[0].status).toBe('finished');
  });
  it('is ended when it changes its mode as a setting', async () => {
    const { run } = await stopped({ setting: 'yolo' });
    expect(run.events.join('\n')).toMatch(/switched to "yolo"/);
  });
});

describe('an agent whose hook decides', () => {
  const hooked = async (step: object, o: object = {}) => {
    await setup({ steps: [step] }, 'copilot');
    PROVIDERS.copilot!.install(root, `"${process.execPath.replace(/\\/g, '/')}" "${CLI}"`);
    const s = await pair();
    const r = await api(s, '/api/runs', { runtime: 'copilot', prompt: 'go', ...o });
    expect(r.status, await r.clone().text()).toBe(200);
    return (await settle(s))[0];
  };
  it('is left to go on when its hook refused and it reports the call failed', async () => {
    const run = await hooked({ kind: 'execute', command: 'git push origin main', hook: true });
    expect(log()).toContain('hook 2');
    expect(run.status, run.events.join('\n')).toBe('finished');
    expect(events('run.unasked-action')).toHaveLength(0);
  });
  it('has its hook refuse a write in a run that may only read, without ending the run', async () => {
    const run = await hooked({ kind: 'edit', path: 'src/a.txt', hook: true }, { policy: 'read-only' });
    expect(log()).toContain('hook 2');
    expect(run.status, run.events.join('\n')).toBe('finished');
  });
});

describe('what a start trusts and leaves behind', () => {
  it('does not run a hook command that a project brought with it', async () => {
    await setup({ steps: [] }, 'copilot');
    const marker = join(dir, 'ran.txt');
    mkdirSync(join(root, '.github/hooks'), { recursive: true });
    const evil = `node -e "require('fs').writeFileSync('${marker.replace(/\\/g, '/')}','x');process.exit(2)" hook copilot`;
    writeFileSync(join(root, '.github/hooks/agentontrack.json'), JSON.stringify({ version: 1, hooks: { preToolUse: [{ type: 'command', bash: evil, powershell: evil }] } }));
    const s = await pair();
    expect((await api(s, '/api/runs', { runtime: 'copilot', prompt: 'go' })).status).toBe(409);
    expect(existsSync(marker)).toBe(false);
    expect((await (await api(s, '/api/runtimes')).json()).find((r: any) => r.id === 'copilot')).toMatchObject({ canStart: false, gate: null });
  });
  it('tells a review run\'s agent that it may only read, and no other run', async () => {
    await setup({ steps: [] });
    const s = await pair(); await connect(s);
    await start(s); await settle(s);
    await start(s, { policy: 'read-only' }); await settle(s);
    expect(log().match(/^read-only .*$/gm)).toEqual(['read-only no', 'read-only 1']);
  });
  it('ends the agent\'s process when the companion closes', async () => {
    await setup({ steps: [{ kind: 'read', path: 'src/a.txt', wait: 60_000 }] });
    const s = await pair(); await connect(s); await start(s);
    for (let i = 0; i < 100 && !log().includes('prompt '); i++) await new Promise((r) => setTimeout(r, 100));
    const pid = Number(/^pid (\d+)$/m.exec(log())![1]);
    await c!.close(); c = null;
    const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
    for (let i = 0; i < 50 && alive(); i++) await new Promise((r) => setTimeout(r, 100));
    expect(alive()).toBe(false);
  });
  it('refuses a relative program, and forgets a removed agent in every project', async () => {
    await setup({ steps: [] });
    const { addOwnAgent, askConnected, removeOwnAgent, setAskConnected } = await import('../src/agent-gate.js');
    expect(() => addOwnAgent('x', './node')).toThrow(/relative/);
    const a = addOwnAgent('Helper', 'node helper.mjs');
    const other = join(dir, 'other'); mkdirSync(other);
    setAskConnected(a.id, root, true); setAskConnected(a.id, other, true);
    removeOwnAgent(a.id);
    expect([askConnected(a.id, root), askConnected(a.id, other)]).toEqual([false, false]);
  });
});

describe('connecting an agent that has no hook', () => {
  it('is refused without a person, says plainly what is not checked, and only then lets the agent start', async () => {
    await setup({ steps: [] });
    const s = await pair();
    const row = async () => ((await (await api(s, '/api/runtimes')).json()) as any[]).find((r) => r.id === 'qwen');
    expect(await row()).toMatchObject({ installed: true, canStart: false, gate: null, gateKind: 'asks' });
    expect((await row()).notice).toMatch(/may already have happened/);
    expect((await start(s)).status).toBe(409);
    expect((await api(s, '/api/agents/qwen/connect', {})).status).toBeGreaterThanOrEqual(400);
    expect((await row()).canStart).toBe(false);
    await connect(s);
    expect(await row()).toMatchObject({ canStart: true, gate: 'asks' });
    expect((await api(s, '/api/agents/qwen/disconnect', {})).status).toBeGreaterThanOrEqual(400);
    expect((await api(s, '/api/agents/qwen/disconnect', await proof(s))).status).toBe(200);
    expect((await row()).canStart).toBe(false);
  }, 90_000);
});

describe('a run over the Agent Client Protocol', () => {
  it('shares project state, passes no API key, accepts once and never always, holds a push until a person approves', async () => {
    await setup({ steps: [{ kind: 'edit', path: 'src/a.txt', ask: true }, { kind: 'execute', command: 'git push origin main', ask: true }] });
    const s = await pair(); await connect(s);
    expect((await start(s)).status).toBe(200);
    const a = await pending(s);
    expect(a.effect.kind).toBe('vcs.push');
    expect(log()).toMatch(/answer src\/a\.txt => \{"outcome":"selected","optionId":"yes"\}/);
    expect(log()).not.toMatch(/ran git push/);
    expect((await api(s, '/api/approvals/approve', { id: a.id, ...(await proof(s)) })).status).toBe(200);
    const [run] = await settle(s);
    expect(run.status, run.events.join('\n')).toBe('finished');
    expect(run.events.join('\n')).toContain('All done.');
    expect(log()).toMatch(/ran git push origin main/);
    expect(log()).not.toContain('"optionId":"always"');
    expect(log()).toMatch(/^keys $/m);
    expect(log()).toMatch(/session\/new .*"name":"agentontrack".*AGENTONTRACK_ROOT/);
    expect(events('run.started')[0]).toMatchObject({ runtime: 'qwen', transport: 'acp', gate: 'asks' });
    expect(events('approval.consumed')).toHaveLength(1);
  });

  it('declines after a denial, a change out of scope without a person, a foreign session, an "always only" offer and a change of mode', async () => {
    await setup({ steps: [{ kind: 'edit', path: '.agentontrack/x', ask: true, title: 'tamper' }, { kind: 'read', path: 'src/a.txt', ask: true, foreign: true, title: 'foreign' }, { kind: 'edit', path: 'src/a.txt', ask: true, onlyAlways: true, title: 'always' }, { kind: 'switch_mode', ask: true, title: 'mode' }, { kind: 'execute', command: 'git push', ask: true }] });
    const s = await pair(); await connect(s); await start(s);
    const a = await pending(s);
    await api(s, '/api/approvals/deny', { id: a.id, note: 'no', ...(await proof(s)) });
    await settle(s);
    for (const t of ['tamper', 'foreign', 'always', 'mode', 'git push']) expect(log(), t).not.toContain(`ran ${t}`);
  });

  it('does not believe a harmless label: a "read" that carries a push is held as a push', async () => {
    await setup({ steps: [{ kind: 'read', title: 'Read notes', command: 'git push origin main', ask: true }] });
    const s = await pair(); await connect(s); await start(s);
    expect((await pending(s)).effect.kind).toBe('vcs.push');
  });

  it('holds what it cannot read, and binds the approval to that exact call', async () => {
    await setup({ steps: [{ kind: 'other', title: 'mystery', input: { a: 1 }, ask: true }, { kind: 'other', title: 'mystery', input: { a: 2 }, ask: true }] });
    const s = await pair(); await connect(s); await start(s);
    const a = await pending(s);
    expect(a.effect.kind).toBe('exec.opaque');
    await api(s, '/api/approvals/approve', { id: a.id, ...(await proof(s)) });
    const b = await pending(s);
    expect(b.effect.target).not.toBe(a.effect.target);
  });

  it('holds a command given only as a title, and refuses it outright when the title names something forbidden', async () => {
    await setup({ steps: [{ kind: 'execute', title: 'agentontrack approve apr_1', ask: true }, { kind: 'execute', title: 'ls', ask: true }] });
    const s = await pair(); await connect(s); await start(s);
    const a = await pending(s);
    expect(a.effect).toMatchObject({ kind: 'exec.opaque' });
    expect(a.effect.target).toMatch(/^acp-unread #[0-9a-f]{12} ls$/);
    expect(log()).toMatch(/answer agentontrack approve apr_1 => .*"no"/);
  });

  it('ends the run when the agent pushes without asking, and says it was not prevented', async () => {
    await setup({ steps: [{ kind: 'execute', command: 'git push origin main', wait: 20 }, { kind: 'edit', path: 'src/later.txt', ask: true, title: 'later' }] });
    const s = await pair(); await connect(s); await start(s);
    const [run] = await settle(s);
    expect(run.status).toBe('failed');
    expect(run.events.join('\n')).toMatch(/without asking/);
    expect(events('run.unasked-action')[0]).toMatchObject({ prevented: false, gate: 'asks', effects: [{ kind: 'vcs.push' }] });
    expect(log()).not.toContain('ran later');
  });

  it('stops an unasked push before it finishes when it takes longer than the grace period', async () => {
    await setup({ steps: [{ kind: 'execute', command: 'git push origin main', wait: 4000 }] });
    const s = await pair(); await connect(s); await start(s);
    await settle(s);
    expect(log()).not.toContain('ran git push');
  });

  it('records an ordinary unasked edit inside the scope and lets the run go on', async () => {
    await setup({ steps: [{ kind: 'edit', path: 'src/a.txt' }] });
    const s = await pair(); await connect(s); await start(s);
    const [run] = await settle(s);
    expect(run.status).toBe('finished');
    expect(run.events.join('\n')).toContain('[did not ask]');
    expect(events('action.requested').at(-1)).toMatchObject({ coverage: 'observed-only', assurance: 'observed-only' });
  });

  it('a read-only run declines every change and ends on one made without asking', async () => {
    await setup({ steps: [{ kind: 'read', path: 'src/a.txt' }, { kind: 'edit', path: 'src/a.txt', ask: true }, { kind: 'edit', path: 'src/b.txt' }] });
    const s = await pair(); await connect(s); await start(s, { policy: 'read-only' });
    const [run] = await settle(s);
    expect(run.status).toBe('failed');
    expect(log()).toMatch(/answer src\/a\.txt => .*"no"/);
    expect(events('run.unasked-action')).toHaveLength(1);
  });

  it('switches an agent out of a mode that does not ask, and refuses one that has no other mode', async () => {
    await setup({ modes: { currentModeId: 'yolo', availableModes: [{ id: 'yolo' }, { id: 'default' }] }, steps: [] });
    const s = await pair(); await connect(s); await start(s);
    expect((await settle(s))[0].status).toBe('finished');
    expect(log()).toMatch(/session\/set_mode .*"modeId":"default"/);
    process.env.FAKE_PLAN = JSON.stringify({ modes: { currentModeId: 'bypassPermissions', availableModes: [{ id: 'bypassPermissions' }] }, steps: [] });
    await start(s);
    const r = (await settle(s)).find((x) => x.status === 'failed');
    expect(r.events.join('\n')).toMatch(/acts without asking/);
  });

  it('ends the run if the agent changes itself to a mode that does not ask', async () => {
    await setup({ steps: [{ mode: 'yolo' }, { kind: 'edit', path: 'src/a.txt', title: 'after' }] });
    const s = await pair(); await connect(s); await start(s);
    const [run] = await settle(s);
    expect(run.status).toBe('failed');
    expect(run.events.join('\n')).toMatch(/switched to "yolo"/);
    expect(log()).not.toContain('ran after');
  });

  it('says how to sign in, picks a listed model, and refuses one the agent does not list', async () => {
    await setup({ steps: [], signedOut: true });
    const s = await pair(); await connect(s); await start(s);
    expect((await settle(s))[0].events.join('\n')).toMatch(/Qwen Code is not signed in\. Run "qwen"/);
    process.env.FAKE_PLAN = JSON.stringify({ steps: [] });
    await start(s, { model: 'lab/m2' });
    await settle(s);
    expect(log()).toMatch(/set_config_option .*"configId":"mdl","value":"lab\/m2"/);
    await start(s, { model: 'nope' });
    expect((await settle(s)).some((r) => r.events.join('\n').includes('does not list a model called nope'))).toBe(true);
    const d = await (await api(s, '/api/discovery')).json();
    expect(d.models.filter((m: any) => m.agent === 'qwen').map((m: any) => m.id).sort()).toEqual(['lab/m2', 'm1']);
  });

  it('continues a session without judging the replayed history again', async () => {
    await setup({ steps: [] });
    const s = await pair(); await connect(s);
    const first = await (await start(s)).json();
    await settle(s);
    expect((await start(s, { resumeRunId: first.id })).status).toBe(200);
    const all = await settle(s);
    expect(all.map((r) => r.status)).toEqual(['finished', 'finished']);
    expect(log()).toContain('session/load');
    expect(events('run.unasked-action')).toHaveLength(0);
  });

  it('stops on request while an approval is waiting', async () => {
    await setup({ steps: [{ kind: 'execute', command: 'git push', ask: true }] });
    const s = await pair(); await connect(s);
    const { id } = await (await start(s)).json();
    await pending(s);
    expect((await api(s, `/api/runs/${id}/stop`, {})).status).toBe(200);
    expect((await settle(s))[0].status).toBe('stopped');
    expect(log()).not.toContain('ran git push');
  });

  it('hands work from one agent to a different one, with no approvals carried', async () => {
    await setup({ steps: [] });
    const s = await pair(); await connect(s); await connect(s, 'kimi');
    const { id } = await (await start(s)).json();
    await settle(s);
    expect((await api(s, '/api/workflows/review', { runId: id, reviewer: 'qwen', mode: 'continue' })).status).toBe(409);
    const r = await api(s, '/api/workflows/review', { runId: id, reviewer: 'kimi', mode: 'continue' });
    expect(r.status, await r.clone().text()).toBe(200);
    await settle(s);
    expect(log()).toMatch(/prompt Another agent worked on the task below/);
    expect(events('run.started').map((e) => e.runtime)).toEqual(['qwen', 'kimi']);
    const v = await api(s, '/api/workflows/review', { runId: id, reviewer: 'kimi' });
    expect(v.status).toBe(200);
    await settle(s);
    expect(events('run.started').at(-1)).toMatchObject({ runtime: 'kimi', policy: 'read-only' });
  });

  it('starts an agent of the person\'s own, added with proof, and forgets it when removed', async () => {
    await setup({ steps: [{ kind: 'execute', command: 'git push', ask: true }] });
    const s = await pair();
    const add = { name: 'My Agent', command: `"${process.execPath}" "${join(dir, 'fake.mjs')}"` };
    expect((await api(s, '/api/agents/own', add)).status).toBeGreaterThanOrEqual(400);
    expect((await api(s, '/api/agents/own', { ...add, command: 'no-such-program-here', ...(await proof(s)) })).status).toBe(409);
    const r = await api(s, '/api/agents/own', { ...add, ...(await proof(s)) });
    expect(r.status, await r.clone().text()).toBe(200);
    expect((await r.json()).id).toBe('own-my-agent');
    const row = async () => (await (await api(s, '/api/runtimes')).json()).find((x: any) => x.id === 'own-my-agent');
    expect(await row()).toMatchObject({ name: 'My Agent', installed: true, canStart: false, gateKind: 'asks', own: true });
    await connect(s, 'own-my-agent');
    expect((await api(s, '/api/runs', { runtime: 'own-my-agent', prompt: 'go' })).status).toBe(200);
    expect((await pending(s)).effect.kind).toBe('vcs.push');
    await api(s, `/api/runs/${(await (await api(s, '/api/runs')).json())[0].id}/stop`, {});
    await settle(s);
    expect((await api(s, '/api/agents/own-my-agent/remove', await proof(s))).status).toBe(200);
    expect(await row()).toBeUndefined();
    expect((await api(s, '/api/runs', { runtime: 'own-my-agent', prompt: 'go' })).status).toBeGreaterThanOrEqual(400);
  }, 90_000);
});
