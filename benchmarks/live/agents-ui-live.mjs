// REAL dashboard (Microsoft Edge) + REAL companion + REAL Claude Code and Codex, in a DISPOSABLE project: the person's path through the Agent dropdown.
// Claude Code: connect, pick it, run a small write. Codex: shown (disabled with its reason) until connected, then pick it, run a read-only question.
//   node benchmarks/live/agents-ui-live.mjs [outfile]
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { Project } from '../../packages/core/dist/index.js';
import { startCompanion } from '../../packages/companion/dist/index.js';
import { stableCommand } from '../../packages/cli/dist/self.js';

const CLI = realpathSync.native(resolve('packages/cli/dist/index.js'));
const shots = resolve('.local/scratch/agents-ui'); mkdirSync(shots, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'aot-agents-ui-'));
process.env.AGENTONTRACK_HOME = join(dir, 'home');
const root = join(dir, 'repo'); mkdirSync(root);
writeFileSync(join(root, 'notes.txt'), 'The secret word is pineapple.\n');
const p0 = new Project(root); p0.human.setGoal({ statement: 'Small checks', scope: { include: ['**'] } }); p0.close();
const c = await startCompanion({ root, selfCommand: stableCommand(process.execPath, CLI), codexApprovalWaitMs: 20_000, codexApprovalPollMs: 500 });
const out = { at: new Date().toISOString(), disposableRepo: true, steps: {} };
const b = await chromium.launch({ channel: 'msedge' });
const page = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
const api = (path) => page.evaluate(async (u) => { const t = localStorage.getItem('aot-csrf'); const r = await fetch(u, { credentials: 'include', headers: t ? { 'x-agentontrack-csrf': t } : {} }); return r.json(); }, path);
const options = () => page.getByLabel('Choose agent').evaluate((s) => [...s.options].map((o) => ({ text: o.text.trim(), value: o.value, disabled: o.disabled })));
// The run a click started is the one whose id was not in the list before it: never "the first in the list", which may be an earlier run.
const runIds = async () => new Set((await api('/api/runs')).map((r) => r.id));
const settleNew = async (before, secs = 240) => { for (let i = 0; i < secs / 3; i++) { const fresh = (await api('/api/runs')).find((r) => !before.has(r.id)); if (fresh && fresh.status !== 'running') return fresh; await page.waitForTimeout(3000); } return { status: 'timeout', events: [] }; };
try {
  await page.goto(c.url);
  await page.getByLabel('Pairing code').fill(c.newPairingCode());
  await page.getByRole('button', { name: 'Pair', exact: true }).click();
  await page.getByTestId('home-screen').waitFor();
  await page.waitForTimeout(3000);
  out.steps['1-dropdown-before-connect'] = await options();
  await page.screenshot({ path: join(shots, '1-before-connect.png') });

  // Claude Code: connect from Home, choose it in the dropdown, send.
  await page.getByTestId('home-connect').click();
  await page.waitForFunction(() => document.querySelector('[name=home-agent]')?.value === 'claude-code', null, { timeout: 30_000 });
  await page.getByLabel('Choose agent').selectOption('claude-code');
  await page.getByLabel('What should your agent do?').fill('Create a file named hello.txt containing exactly the word hi. Do nothing else.');
  await page.screenshot({ path: join(shots, '2-claude-selected.png') });
  const before1 = await runIds();
  await page.getByTestId('home-start').click();
  const r1 = await settleNew(before1);
  out.steps['2-claude-run'] = { runId: r1.id, status: r1.status, runtime: r1.runtime ?? r1.agent ?? r1.kind, events: (r1.events ?? []).slice(-6).map((e) => String(e).slice(0, 200)), helloExists: existsSync(join(root, 'hello.txt')), hello: existsSync(join(root, 'hello.txt')) ? readFileSync(join(root, 'hello.txt'), 'utf8').trim() : null };
  await page.screenshot({ path: join(shots, '3-claude-result.png') });

  // Codex: connect through the Agents screen's own API (what its Connect button calls), then wait for the tool check and select it.
  await page.goto(c.url); await page.getByTestId('home-screen').waitFor();
  await api('/api/runtimes');
  await page.evaluate(async () => { const t = localStorage.getItem('aot-csrf'); await fetch('/api/agents/codex/connect', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json', ...(t ? { 'x-agentontrack-csrf': t } : {}) }, body: '{}' }); });
  let codexReady = false;
  for (let i = 0; i < 40 && !codexReady; i++) { await page.reload(); await page.getByTestId('home-screen').waitFor(); await page.waitForTimeout(1500); codexReady = (await options()).some((o) => o.value === 'codex' && !o.disabled); if (!codexReady) await page.waitForTimeout(3000); }
  out.steps['3-dropdown-after-codex-connect'] = await options();
  const rt = (await api('/api/runtimes')).find((x) => x.id === 'codex');
  out.steps['3-codex-runtime'] = { installed: rt?.installed, authenticated: rt?.authenticated, canStart: rt?.canStart, reason: rt?.reason };
  if (codexReady) {
    await page.getByLabel('Choose agent').selectOption('codex');
    await page.screenshot({ path: join(shots, '4-codex-selected.png') });
    await page.locator('summary', { hasText: 'More options' }).click();
    await page.locator('[name=home-mode]').selectOption('read-only');
    await page.getByLabel('What should your agent do?').fill('Read notes.txt and tell me the secret word in one short sentence. Do not modify any file.');
    const before2 = await runIds();
    await page.getByTestId('home-start').click();
    const r2 = await settleNew(before2);
    out.steps['4-codex-run'] = { runId: r2.id, differentRunFromClaude: r2.id !== r1.id, status: r2.status, runtime: r2.runtime ?? r2.agent ?? r2.kind, answeredPineapple: JSON.stringify(r2.events ?? []).toLowerCase().includes('pineapple'), events: (r2.events ?? []).slice(-6).map((e) => String(e).slice(0, 200)), notesUnchanged: readFileSync(join(root, 'notes.txt'), 'utf8') === 'The secret word is pineapple.\n' };
    await page.screenshot({ path: join(shots, '5-codex-result.png') });
  }
} catch (e) { out.error = String((e && e.message) || e).slice(0, 500); await page.screenshot({ path: join(shots, 'error.png') }).catch(() => undefined); }
finally { await b.close(); await c.close(); }
writeFileSync(process.argv[2] ?? join(shots, 'agents-ui-live.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 1));
process.exit(0);
