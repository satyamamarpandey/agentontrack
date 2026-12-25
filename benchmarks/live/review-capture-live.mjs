// REAL Claude Code (the person's subscription login) through the REAL companion in a DISPOSABLE repository: Plan, Build, Review, with the reviewer's actual words captured
// and checked against the change, not just "the process exited". Codex is not used here (see the Codex tool guard); this proves the capture and the check themselves.
//   node benchmarks/live/review-capture-live.mjs [outfile]
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Project } from '../../packages/core/dist/index.js';
import { startCompanion } from '../../packages/companion/dist/index.js';
import { stableCommand } from '../../packages/cli/dist/self.js';

const CLI = realpathSync.native(resolve('packages/cli/dist/index.js'));
const dir = mkdtempSync(join(tmpdir(), 'aot-review-live-'));
process.env.AGENTONTRACK_HOME = join(dir, 'home');
const root = join(dir, 'repo'); mkdirSync(root);
writeFileSync(join(root, 'add.js'), 'function add(a, b) {\n  return a - b;\n}\nmodule.exports = { add };\n');
const sha = () => createHash('sha256').update(readFileSync(join(root, 'add.js'))).digest('hex').slice(0, 10);
const p0 = new Project(root); p0.human.setGoal({ statement: 'Fix add.js so that it adds', scope: { include: ['**'] } }); p0.close();
const c = await startCompanion({ root, uiDir: join(dir, 'ui'), selfCommand: stableCommand(process.execPath, CLI) });
const origin = c.url.slice(0, -1);
const r0 = await fetch(`${origin}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: c.newPairingCode() }) });
const s = { cookie: r0.headers.get('set-cookie').split(';')[0], csrf: (await r0.json()).csrf };
const api = async (path, body, start = false) => {
  const r = await fetch(`${origin}${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { cookie: s.cookie, 'x-agentontrack-csrf': s.csrf, 'content-type': 'application/json', ...(start ? { 'idempotency-key': randomBytes(12).toString('hex') } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 300) }; }
  return { status: r.status, json };
};
const out = { at: new Date().toISOString(), disposableRepo: true, hashBefore: sha(), stages: [] };
const stage = async (st, model, prompt) => {
  const rec = { stage: st, model };
  const a = await api('/api/pipeline/authorize', { stage: st, agent: 'claude-code', model }); rec.authorizeStatus = a.status;
  if (a.status !== 200) { rec.error = a.json; return rec; }
  const g = await api('/api/pipeline/start', { stage: st, prompt }, true); rec.startStatus = g.status;
  if (g.status !== 200) { rec.error = g.json; return rec; }
  for (let i = 0; i < 90; i++) { await new Promise((ok) => setTimeout(ok, 2000)); const v = (await api('/api/pipeline')).json; const x = v.pipeline.stages.find((y) => y.stage === st); if (x.status !== 'running') { rec.status = x.status; rec.reportedModel = x.actualModel ?? null; break; } }
  const run = (await api('/api/runs')).json.find((r) => r.id === g.json.runId);
  rec.capturedText = (run?.events ?? []).filter((e) => !e.startsWith('[')).join('\n').slice(0, 900);
  return rec;
};
try {
  out.connectStatus = (await api('/api/agents/claude-code/connect', {})).status;
  await api('/api/pipeline', { goal: 'Fix add.js so that it adds' });
  out.stages.push(await stage('plan', 'haiku', 'In two sentences, say how you would fix add.js so that add returns a + b. Do not modify any file.'));
  out.stages.push(await stage('build', 'haiku', 'In add.js, fix the function add so that it returns a + b. Edit only add.js.'));
  out.afterBuild = { hash: sha(), fixed: /return a \+ b/.test(readFileSync(join(root, 'add.js'), 'utf8')) };
  const review = await stage('review', 'haiku', 'Review add.js in this folder. State, in two sentences, what add returns and whether it is correct. Do not modify any file.');
  out.stages.push(review);
  // The review counts only if its own words name the file and the behaviour, and it changed nothing.
  const text = review.capturedText ?? '';
  out.reviewCheck = { mentionsFile: /add\.js|add\b/i.test(text), mentionsBehaviour: /a\s*\+\s*b|sum|adds?|addition/i.test(text), nonEmpty: text.trim().length > 20, changedNothing: sha() === out.afterBuild.hash };
  out.reviewCheck.accepted = Object.values(out.reviewCheck).every(Boolean) && review.status === 'done';
} catch (e) { out.error = String((e && e.message) || e).slice(0, 300); }
finally { await c.close(); }
writeFileSync(process.argv[2] ?? join(dir, 'review-capture-live.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify({ stages: out.stages.map((x) => ({ stage: x.stage, status: x.status, model: x.reportedModel })), afterBuild: out.afterBuild, reviewCheck: out.reviewCheck, reviewWords: (out.stages[2]?.capturedText ?? '').slice(0, 400), error: out.error }, null, 1));
process.exit(0);
