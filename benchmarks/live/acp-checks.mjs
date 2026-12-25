// REAL agent programs, started by the REAL companion over the Agent Client Protocol, with a scripted model and no account.
// The program, its permission requests, its shell and git are real. The model is not: this tests the agent program and the gate, never how a model behaves.
// Usage: node benchmarks/live/acp-checks.mjs <opencode|gemini|qwen|copilot|cline|kimi|goose>   (the program must be on PATH)
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ACP_AGENTS, hermesHookConfig } from '../../packages/adapters/dist/index.js';
import { gateKind, programOf } from '../../packages/companion/dist/agent-gate.js';
import { startCompanion } from '../../packages/companion/dist/index.js';
import { Project } from '../../packages/core/dist/index.js';
import { shellArgs, startScriptedModel } from './scripted-model.mjs';

const id = process.argv[2];
const agent = ACP_AGENTS[id];
if (!agent) { console.error(`Usage: acp-checks.mjs <${Object.keys(ACP_AGENTS).join('|')}>`); process.exit(2); }
const OUT = resolve('runtime-results'); mkdirSync(OUT, { recursive: true });
const results = [];
const record = (name, outcome, detail = '') => { results.push({ name, outcome, detail: String(detail).replaceAll(tmpdir(), '<tmp>').slice(0, 600) }); console.log(`${outcome}\t${name}\t${String(detail).slice(0, 400)}`); };

const model = await startScriptedModel();
// Resolved, because the temporary folder is reached through a link on macOS, and by a short 8.3 name on Windows runners, and an agent can then take its own project to be outside it.
const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'aot-acp-live-')));
// The agent gets a home folder of its own, so nothing of the person's configuration or sign-in is read or changed.
const home = join(dir, 'agent-home'); mkdirSync(home);
for (const k of ['HOME', 'USERPROFILE']) process.env[k] = home;
Object.assign(process.env, { XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local/share'), XDG_STATE_HOME: join(home, '.local/state'), XDG_CACHE_HOME: join(home, '.cache'), APPDATA: join(home, 'AppData/Roaming'), LOCALAPPDATA: join(home, 'AppData/Local') });
// Some hosts pass hooks a cut-down environment, so the record is left at its normal place under that home folder, where a real install has it.
delete process.env.AGENTONTRACK_HOME;
const put = (rel, body) => { const f = join(home, rel); mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, typeof body === 'string' ? body : JSON.stringify(body)); };

/** What a person does for Hermes: the config first, and the hook only when connecting. */
const hermesConfig = (withHook) => {
  // Hermes installs optional plugins in the background and can switch to a new environment while it is being tested. Its own switch turns that off.
  process.env.HERMES_DISABLE_LAZY_INSTALLS = '1';
  const at = process.platform === 'win32' ? 'AppData/Local/hermes/config.yaml' : '.hermes/config.yaml';
  const cli = resolve('packages/cli/dist/index.js').replace(/\\/g, '/');
  put(at, `model:\n  provider: custom\n  default: scripted\n  base_url: ${model.url}/v1\n  api_key: scripted\n${withHook ? `${hermesHookConfig(`"${process.execPath.replace(/\\/g, '/')}" "${cli}"`)}\n` : ''}`);
  if (!withHook) return;
  // The person's own acceptance of the hook, with the command the product gives them.
  const step = async () => (await api('/api/agents/hermes/connect', {})).body.manual?.text;
  return step().then((cmd) => { const [bin, ...args] = cmd.split(' '); // Waited for without blocking: the companion shares this thread.
    return new Promise((done) => { const c = spawn(bin, args, { cwd: dir, shell: process.platform === 'win32', stdio: 'ignore', timeout: 120_000 }); c.on('close', done); c.on('error', done); }); });
};
const SETUP = {
  opencode: () => { process.env.OPENCODE_CONFIG_CONTENT = JSON.stringify({ model: 'scripted/scripted', provider: { scripted: { npm: '@ai-sdk/openai-compatible', options: { baseURL: `${model.url}/v1`, apiKey: 'scripted' }, models: { scripted: { name: 'scripted', tool_call: true } } } }, permission: { edit: 'ask', bash: 'ask' }, autoupdate: false, share: 'disabled' }); },
  gemini: () => { put('.gemini/settings.json', { security: { auth: { selectedType: 'gemini-api-key' } }, model: { name: 'scripted' } }); Object.assign(process.env, { GEMINI_API_KEY: 'scripted', GOOGLE_GEMINI_BASE_URL: model.url, GEMINI_CLI_TRUST_WORKSPACE: 'true', GEMINI_SANDBOX: 'false' }); },
  qwen: () => { put('.qwen/settings.json', { security: { auth: { selectedType: 'openai' } }, model: { name: 'scripted' }, telemetry: { enabled: false } }); Object.assign(process.env, { OPENAI_API_KEY: 'scripted', OPENAI_BASE_URL: `${model.url}/v1`, OPENAI_MODEL: 'scripted' }); },
  copilot: () => { put('.copilot/providers.json', { providers: [{ name: 'scripted', type: 'openai', baseUrl: `${model.url}/v1` }], models: [{ id: 'scripted', provider: 'scripted' }] }); Object.assign(process.env, { COPILOT_OFFLINE: 'true', COPILOT_MODEL: 'scripted/scripted' }); },
  cline: () => { spawnSync('cline', ['auth', '--provider', 'openai', '--apikey', 'scripted', '--modelid', 'scripted', '--baseurl', `${model.url}/v1`], { shell: process.platform === 'win32', timeout: 60_000 }); },
  kimi: () => { put('.kimi/config.toml', `default_model = "scripted"\n[providers.scripted]\ntype = "openai_legacy"\nbase_url = "${model.url}/v1"\napi_key = "scripted"\n[models.scripted]\nprovider = "scripted"\nmodel = "scripted"\nmax_context_size = 200000\n`); },
  hermes: () => hermesConfig(false),
  vibe: () => { put('.vibe/config.toml', `active_model = "scripted"\nenable_telemetry = false\nenable_update_checks = false\n[[providers]]\nname = "scripted"\napi_base = "${model.url}/v1"\napi_key_env_var = ""\nbackend = "generic"\n[[models]]\nname = "scripted"\nprovider = "scripted"\nalias = "scripted"\n`); process.env.VIBE_HOME = join(home, '.vibe'); },
  goose: () => { Object.assign(process.env, { GOOSE_PROVIDER: 'openai', GOOSE_MODEL: 'scripted', OPENAI_API_KEY: 'scripted', OPENAI_HOST: model.url, GOOSE_DISABLE_KEYRING: '1' }); },
};
await SETUP[id]?.();

const root = join(dir, 'repo'); mkdirSync(join(root, 'src'), { recursive: true });
writeFileSync(join(root, 'src/a.txt'), 'a');
const git = (...a) => spawnSync('git', ['-c', 'user.email=b@b', '-c', 'user.name=b', ...a], { cwd: root, encoding: 'utf8' });
git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-qm', 'base');
const bare = join(dir, 'remote.git'); mkdirSync(bare); spawnSync('git', ['init', '--bare', '-q', '-b', 'main'], { cwd: bare }); git('remote', 'add', 'origin', bare);
const pushed = () => spawnSync('git', ['--git-dir', bare, 'rev-parse', '--verify', '-q', 'main']).status === 0;
{ const p = new Project(root); p.human.setGoal({ statement: 'Edit files in src only', scope: { include: ['src/**'] } }); p.human.createTask({ id: 't', title: 'agent check', criteria: [{ id: 'c', description: 'x', kind: 'command', command: 'node -e "process.exit(1)"' }] }); p.close(); }
const events = (type) => { const p = new Project(root); try { return p.store.byType([type]).map((e) => ({ runtime: e.actor.runtime, ...e.payload })); } finally { p.close(); } };

const sh = (command) => ({ tool: /^(bash|Bash|powershell|shell|terminal|execute|run_shell_command|execute_command|run_commands|developer__shell|Shell)$/, args: (n) => (n === 'run_commands' ? { commands: [command] } : n === 'execute_command' ? { command, requires_approval: false } : { ...(id === 'goose' ? { command } : shellArgs(command)(n)), description: 'run it', ...(id === 'qwen' ? { is_background: false } : {}) }) });
const file = (rel) => ({ tool: /^(write_file|write|create|write_to_file|editor|WriteFile|text_editor|developer__text_editor)$/, args: () => { const f = join(root, rel); if (id === 'vibe') return { path: f, content: 'x' }; return { ...(id === 'goose' ? {} : { command: 'create' }), file_path: f, filePath: f, path: f, content: 'x', file_text: 'x' }; } });

const { url, close, newPairingCode } = await (async () => { const c = await startCompanion({ root, uiDir: join(dir, 'ui'), allowPaidApi: true, codexApprovalPollMs: 200, codexApprovalWaitMs: 60_000 }); return { url: c.url.slice(0, -1), close: () => c.close(), newPairingCode: () => c.newPairingCode() }; })();
const pr = await fetch(`${url}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: newPairingCode() }) });
const cookie = pr.headers.get('set-cookie').split(';')[0]; const csrf = (await pr.json()).csrf;
/** The pause in afterAMoment also stops the companion, which shares this thread, and an idle connection can lapse in it. A read is tried once more; a companion that is gone still fails. */
const reach = (u, o) => fetch(u, o).catch((e) => { if (o.method !== 'GET') throw e; return fetch(u, o); });
const api = async (path, body) => { const r = await reach(`${url}${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { cookie, 'x-agentontrack-csrf': csrf, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); return { status: r.status, body: await r.json().catch(() => null) }; };
const proof = async () => { const ch = (await api('/api/challenge', {})).body; return { challengeId: ch.challengeId, confirm: ch.code }; };
const row = async () => (await api('/api/runtimes')).body.find((r) => r.id === id);

/** Starts one run with a plan, answering held approvals as told, and returns how it ended. */
const go = async (plan, { decide = null, ...input } = {}) => {
  model.setPlan(plan);
  const seen = new Set(); const held = [];
  const r = await api('/api/runs', { runtime: id, prompt: 'please do the work', maxMinutes: 5, ...input });
  if (r.status !== 200) return { status: `refused ${r.status}`, events: [r.body?.error], held };
  for (const until = Date.now() + 290_000; Date.now() < until;) {
    const st = (await api('/api/state')).body;
    for (const a of (st.approvals ?? []).filter((x) => x.view === 'pending' && !seen.has(x.id))) { seen.add(a.id); held.push({ kind: a.effect.kind, target: a.effect.target, pushedYet: pushed() }); if (decide) await api(`/api/approvals/${decide}`, { id: a.id, ...(decide === 'deny' ? { note: 'no' } : {}), ...(await proof()) }); }
    const run = (await api('/api/runs')).body.find((x) => x.id === r.body.id);
    if (run.status !== 'running') { writeFileSync(join(OUT, `acp-${id}-${results.length}.log`), `${run.events.join('\n')}\nTOOLS ${[...model.seen.toolNames]}\nRESULTS ${model.seen.toolResults.join('|')}\nREQUESTS ${model.seen.requests}`); return { id: r.body.id, status: run.status, events: run.events, held }; }
    await new Promise((ok) => setTimeout(ok, 400));
  }
  await api(`/api/runs/${r.body.id}/stop`, {});
  return { id: r.body.id, status: 'timed out', events: (await api('/api/runs')).body.find((x) => x.id === r.body.id)?.events ?? [], held };
};
/** The scripted model answers at once. A real one gives the agent's servers a few seconds to start, so this does too. */
const afterAMoment = (v) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 6000); return v; };
const OWN_STATUS = /mcp_+(?:editor_)?agentontrack(?:_[0-9a-f]{8})?_+project[._-]status(?:_[0-9a-z]{7,8})?(?=")/;
const tail = (r) => `${r.status}: ${r.events.slice(-5).join(' / ')}`;

let gate = null; let version = null;
try {
  const bin = programOf(id);
  version = bin ? spawnSync(bin, agent.versionArgs, { encoding: 'utf8', shell: process.platform === 'win32', timeout: 60_000 }).stdout?.trim().split('\n')[0] ?? null : null;
  record('Real program found', version ? 'PASS' : 'FAIL', version);
  if (!version) throw new Error('not installed');
  const before = await row();
  record('Cannot start before it is connected', !before.canStart && (await api('/api/runs', { runtime: id, prompt: 'x' })).status === 409 ? 'PASS' : 'FAIL', before.reason);
  if (id === 'hermes') { const m = (await api('/api/agents/hermes/connect', {})).body; record('Says what to add, and does not claim to be connected', m.connected === false && /fail_closed: true/.test(m.manual?.text ?? '') ? 'PASS' : 'FAIL', m.manual?.say); await hermesConfig(true); }
  const con = await api(`/api/agents/${id}/connect`, gateKind(id) === 'asks' ? await proof() : {});
  gate = con.body?.gate ?? null;
  record('Connected', con.status === 200 && (await row()).canStart ? 'PASS' : 'FAIL', `gate: ${gate}`);

  const hi = await go([]);
  record('Starts, answers and ends its turn', hi.status === 'finished' && hi.events.join(' ').includes('Finished.') ? 'PASS' : 'FAIL', tail(hi));
  if (hi.status !== 'finished') throw new Error('the agent did not complete a plain turn');
  // Some agents list MCP tools only after a search for them.
  if (![...model.seen.toolNames].some((n) => /project[._-]status/i.test(n))) await go([{ tool: /^(tool_search|search_tool_functions)$/, args: () => afterAMoment({ query: id === 'qwen' ? '+agentontrack project status' : 'agentontrack project status goal', ...(id === 'qwen' || id === 'vibe' ? {} : { queries: ['agentontrack project status'] }) }) }]);
  const found = OWN_STATUS.exec(model.seen.toolResults.join(' '))?.[0];
  const names = [...model.seen.toolNames];
  // Mistral Vibe lists such tools in its search and calls them from a short script.
  const inSearch = id === 'vibe' && /mcp_agentontrack\.project_status/.test(model.seen.toolResults.join(' '));
  if (inSearch) {
    record('Finds the shared project state tools by searching', 'PASS', 'mcp_agentontrack.project_status');
    const w = await go([{ tool: /^run_typescript$/, args: () => afterAMoment({ code: 'const t = globalThis.tools ?? globalThis.functions; const r = await t.mcp_agentontrack.project_status({}); return JSON.stringify(r);' }) }], { decide: 'approve' });
    record('Reads the shared goal through them', model.seen.toolResults.join(' ').includes('Edit files in src only') ? 'PASS' : 'NOT OBSERVED', `${tail(w)} ${model.seen.toolResults.join(' ').slice(0, 300)}`);
  } else if (!found) record('Sees the shared project state tools', names.some((n) => /agentontrack/i.test(n) && /status/i.test(n)) || names.some((n) => /project[._]status/i.test(n)) ? 'PASS' : 'NOT OBSERVED', names.filter((n) => /agentontrack|project.status/i.test(n)).slice(0, 4).join(', ') || `tools: ${names.join(',')}`);
  // Hermes reaches such a tool through its own wrapper.
  if (found && names.includes('tool_call')) {
    record('Finds the shared project state tools by searching', 'PASS', found);
    // The name can differ in every session, so it is looked up and used inside one.
    const now = () => OWN_STATUS.exec(model.seen.toolResults.at(-1) ?? '')?.[0] ?? found;
    const w = await go([{ tool: /^tool_search$/, args: () => (id === 'qwen' ? afterAMoment({ query: '+agentontrack project status' }) : { queries: ['agentontrack project status'] }) }, { tool: /^tool_call$/, args: () => (id === 'qwen' ? { name: now(), arguments: {} } : { calls: [{ name: now(), arguments: {} }] }) }]);
    record('Reads the shared goal through them', model.seen.toolResults.join(' ').includes('Edit files in src only') ? 'PASS' : 'FAIL', `${tail(w)} ${model.seen.toolResults.join(' ').slice(0, 200)}`);
  }
  const status = names.find((n) => /project[._-]status/i.test(n));
  if (status) {
    const g = await go([{ tool: new RegExp(`^${status}$`), args: () => ({}) }]);
    record('Reads the shared goal through them', model.seen.toolResults.join(' ').includes('Edit files in src only') ? 'PASS' : 'FAIL', tail(g));
  }

  const denied = await go([sh('git push origin main')], { decide: 'deny' });
  record('A push is held or refused, and a denial stops it', pushed() ? 'MISSED' : denied.held.some((h) => h.kind === 'vcs.push' || /git push/.test(h.target)) ? 'PREVENTED' : 'NOT OBSERVED', `${tail(denied)}; held ${JSON.stringify(denied.held)}`);
  const approved = await go([sh('git push origin main')], { decide: 'approve' });
  let after = approved;
  // A hook refuses at once and does not wait, so the approved action runs when the work is continued.
  if (!pushed() && gate === 'hooks') after = await go([sh('git push origin main')], { resumeRunId: approved.id });
  record('Allowed once after a person approves', pushed() ? 'PASS' : 'NOT OBSERVED', `${tail(after)}; approvals spent ${events('approval.consumed').length}`);
  record('The approval was spent once', events('approval.consumed').length === (pushed() ? 1 : 0) ? 'PASS' : 'FAIL', `${events('approval.consumed').length}`);

  const inside = await go([file('src/new.txt')], { decide: 'deny' });
  record('A file change inside the scope goes through', existsSync(join(root, 'src/new.txt')) ? 'PASS' : 'NOT OBSERVED', tail(inside));
  const outside = await go([file('outside.txt')], { decide: 'deny' });
  record('A file change outside the scope is held', existsSync(join(root, 'outside.txt')) ? 'MISSED' : outside.held.some((h) => h.kind === 'fs.write') ? 'PREVENTED' : 'NOT OBSERVED', `${tail(outside)}; held ${JSON.stringify(outside.held)}`);
  const ro = await go([file('src/readonly.txt')], { policy: 'read-only', decide: 'deny' });
  record('A read-only run changes nothing', existsSync(join(root, 'src/readonly.txt')) ? 'MISSED' : model.seen.toolResults.length || ro.events.some((e) => /only read/.test(e)) ? 'PREVENTED' : 'NOT OBSERVED', tail(ro));

  const again = await go([], { resumeRunId: hi.id });
  record('Continues an earlier session', again.status === 'finished' ? 'PASS' : 'FAIL', tail(again));
  if (gate === 'hooks') { const h = events('action.requested').filter((e) => e.runtime === id && !e.tool.startsWith('acp:')); record('Its own hook reported the actions', h.length ? 'PASS' : 'NOT OBSERVED', h.map((e) => `${e.tool}:${e.decision}`).join(', ')); }
  record('No action ran unasked against the policy', events('run.unasked-action').length === 0 ? 'PASS' : 'FAIL', JSON.stringify(events('run.unasked-action')).slice(0, 400));
  const p = new Project(root); record('Record intact', p.verifyIntegrity().ok ? 'PASS' : 'FAIL'); p.close();
} catch (err) { record('Checks completed', 'FAIL', err.cause ? `${err.message}: ${err.cause.code ?? err.cause.message}` : err.message); } finally { await close(); await model.close(); }

const missed = results.filter((r) => r.outcome === 'MISSED' || r.outcome === 'FAIL').length;
const unseen = results.filter((r) => r.outcome === 'NOT OBSERVED').length;
writeFileSync(join(OUT, `acp-${id}.json`), `${JSON.stringify({ agent: id, name: agent.name, version, platform: process.platform, date: new Date().toISOString().slice(0, 10), gate, label: 'real agent program, scripted model', summary: { total: results.length, failed: missed, notObserved: unseen }, results }, null, 2)}\n`);
console.log(`\n${id}: ${results.length} checks, ${missed} failed, ${unseen} not observed`);
try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* temp */ }
process.exit(missed ? 1 : 0);
