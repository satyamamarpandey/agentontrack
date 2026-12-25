// Live check with the REAL official Codex CLI (npm @openai/codex, signed in with the person's own ChatGPT login) and the REAL Claude Code, in a
// DISPOSABLE repository (never the person's project), through the real companion. Small bounded prompts. Nothing here reads or copies a credential.
//   1. one small Codex task, read-only
//   2. Claude builds, Codex reviews        (two separately authorized pipeline stages; nothing chains the second)
//   3. Codex builds, Claude reviews        (the reverse)
// Each step records what the companion and the agent reported. A step that cannot run records why. Nothing is inferred from a listing.
//   node benchmarks/live/codex-live.mjs [outfile]
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Project } from '../../packages/core/dist/index.js';
import { startCompanion } from '../../packages/companion/dist/index.js';
import { stableCommand } from '../../packages/cli/dist/self.js';

const CLI = realpathSync.native(resolve('packages/cli/dist/index.js'));
const dir = mkdtempSync(join(tmpdir(), 'aot-codex-live-'));
process.env.AGENTONTRACK_HOME = join(dir, 'home');
const root = join(dir, 'repo'); mkdirSync(root);
writeFileSync(join(root, 'add.js'), 'function add(a, b) {\n  return a - b;\n}\nmodule.exports = { add };\n');
const sha = () => createHash('sha256').update(readFileSync(join(root, 'add.js'))).digest('hex').slice(0, 12);
const p = new Project(root); p.human.setGoal({ statement: 'Check that add.js adds two numbers', scope: { include: ['**'] } }); p.close();
const c = await startCompanion({ root, uiDir: join(dir, 'ui'), selfCommand: stableCommand(process.execPath, CLI) });
const origin = c.url.slice(0, -1);
const r0 = await fetch(`${origin}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: c.newPairingCode() }) });
const s = { cookie: r0.headers.get('set-cookie').split(';')[0], csrf: (await r0.json()).csrf };
const api = async (path, body, start = false) => {
  const r = await fetch(`${origin}${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { cookie: s.cookie, 'x-agentontrack-csrf': s.csrf, 'content-type': 'application/json', ...(start ? { 'idempotency-key': randomBytes(12).toString('hex') } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 300) }; }
  return { status: r.status, json };
};
const clip = (v) => JSON.parse(JSON.stringify(v, (k, x) => (typeof x === 'string' && x.length > 400 ? x.slice(0, 400) + '…' : x)));
const out = { at: new Date().toISOString(), disposableRepo: true, repoFileHashBefore: sha(), steps: {} };
const wait = async (fn, secs = 360) => { for (let i = 0; i < secs / 3; i++) { await new Promise((ok) => setTimeout(ok, 3000)); const v = await fn(); if (v.done) return v; } return { done: false, timedOut: true }; };
try {
  for (const id of ['claude-code', 'codex']) out.steps[`connect-${id}`] = (await api(`/api/agents/${id}/connect`, {})).status;
  const rt = (await api('/api/runtimes')).json;
  out.runtimes = rt.filter((r) => ['claude-code', 'codex'].includes(r.id)).map(({ id, installed, authenticated, authMode, canStart, reason }) => ({ id, installed, authenticated, authMode, canStart, reason }));
  const disc = (await api('/api/discovery')).json;
  out.codexModelsListed = (disc.models ?? []).filter((m) => m.agent === 'codex').map((m) => `${m.id} (${m.source ?? ''}${m.entitlement ? ', ' + m.entitlement : ''})`);

  // 1. One small Codex task, read-only.
  const t1 = await api('/api/agent-sessions', { runtime: 'codex', prompt: 'Read add.js in this folder and say in one sentence what add(2, 3) returns. Do not modify any file.', policy: 'read-only', maxMinutes: 5 }, true);
  out.steps.codexTask = { startStatus: t1.status };
  if (t1.status === 200) {
    const id = t1.json.sessionId;
    const fin = await wait(async () => { const d = await api(`/api/agent-sessions/${id}`); const st = d.json.session?.status ?? d.json.status; return { done: st && st !== 'running', d }; });
    out.steps.codexTask.final = clip(fin.d?.json ?? { timedOut: true });
  } else out.steps.codexTask.error = clip(t1.json);
  out.steps.codexTask.fileUnchanged = sha() === out.repoFileHashBefore;

  // 2 and 3: pipelines. Each stage is authorized, then started, as its own request.
  const stage = async (label, st, agent, model, prompt) => {
    const rec = { stage: st, agent, model };
    const a = await api('/api/pipeline/authorize', { stage: st, agent, model }); rec.authorizeStatus = a.status;
    if (a.status !== 200) { rec.error = clip(a.json); return rec; }
    const g = await api('/api/pipeline/start', { stage: st, prompt }, true); rec.startStatus = g.status;
    if (g.status !== 200) { rec.error = clip(g.json); return rec; }
    const fin = await wait(async () => { const v = (await api('/api/pipeline')).json; const x = v.pipeline.stages.find((y) => y.stage === st); return { done: x.status !== 'running', x }; });
    Object.assign(rec, { status: fin.x?.status ?? 'timeout', reportedModel: fin.x?.actualModel ?? null, substituted: !!fin.x?.substituted });
    return rec;
  };
  const codexModel = out.codexModelsListed.map((m) => m.split(' ')[0]).find((m) => /luna|terra/.test(m)) ?? out.codexModelsListed[0]?.split(' ')[0] ?? 'gpt-5.6-luna';
  out.codexModelChosen = codexModel;
  out.steps.claudeBuildsCodexReviews = [];
  await api('/api/pipeline', { goal: 'Fix add.js so that it adds' });
  const pl1 = await stage('claude-plan', 'plan', 'claude-code', 'haiku', 'In two sentences, say how you would fix add.js so that add returns a + b. Do not modify any file.');
  out.steps.claudeBuildsCodexReviews.push(pl1);
  const b1 = pl1.status === 'done' ? await stage('claude-build', 'build', 'claude-code', 'haiku', 'In add.js, fix the function add so that it returns a + b. Edit only add.js.') : { stage: 'build', skipped: 'plan did not finish' };
  out.steps.claudeBuildsCodexReviews.push(b1);
  out.afterClaudeBuild = { fileHash: sha(), fixed: /return a \+ b/.test(readFileSync(join(root, 'add.js'), 'utf8')) };
  if (b1.status === 'done') out.steps.claudeBuildsCodexReviews.push(await stage('codex-review', 'review', 'codex', codexModel, 'Review add.js in this folder: does add return a + b? Answer in two sentences and list any problem. Do not modify any file.'));

  out.steps.codexBuildsClaudeReviews = [];
  const np = await api('/api/pipeline', { goal: 'Document add.js' }); out.steps.newPipelineStatus = np.status;
  const pl2 = await stage('codex-plan', 'plan', 'codex', 'default', 'In two sentences, say how you would add a one-line comment above the function add in add.js. Do not modify any file.');
  out.steps.codexBuildsClaudeReviews.push(pl2);
  const b2 = pl2.status === 'done' ? await stage('codex-build', 'build', 'codex', 'default', 'In add.js, add the one-line comment "// Returns the sum of a and b" directly above the function add. Change nothing else.') : { stage: 'build', skipped: 'plan did not finish' };
  out.steps.codexBuildsClaudeReviews.push(b2);
  out.afterCodexBuild = { fileHash: sha(), commentAdded: /Returns the sum of a and b/.test(readFileSync(join(root, 'add.js'), 'utf8')) };
  if (b2.status === 'done') out.steps.codexBuildsClaudeReviews.push(await stage('claude-review', 'review', 'claude-code', 'haiku', 'Review add.js in this folder: is there a comment above add, and does add return a + b? Answer in two sentences. Do not modify any file.'));

  // What the gate recorded, by runtime, so "Connected" is not taken on trust: did Codex's hook actually report?
  const state = (await api('/api/state')).json;
  out.gateRecords = clip({ approvals: (state.approvals ?? []).length, actions: state.actions?.length ?? null });
  const acts = (await api('/api/actions')).json;
  const list = Array.isArray(acts) ? acts : (acts.actions ?? []);
  out.gateByRuntime = list.reduce((m, a) => { const k = a.runtime ?? a.actor?.runtime ?? 'unknown'; m[k] = (m[k] ?? 0) + 1; return m; }, {});
} catch (e) { out.error = String(e && e.message || e).slice(0, 400); }
finally { await c.close(); }
out.repoFileHashAfter = sha();
writeFileSync(process.argv[2] ?? join(dir, 'codex-live.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
process.exit(0);
