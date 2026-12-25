// A customer's whole path on the DESKTOP, in real Microsoft Edge, with the REAL companion and the REAL Claude Code and Codex, in a disposable project (a throwaway git repo with a local bare "origin").
// Every step is recorded with what was observed and a screenshot; a failing step does not stop the run. The "human" acts only through the dashboard's own dialogs (reads the code, types it back).
//   node benchmarks/live/uat-customer-live.mjs [outfile]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { Project } from '../../packages/core/dist/index.js';
import { startCompanion } from '../../packages/companion/dist/index.js';
import { stableCommand } from '../../packages/cli/dist/self.js';

const CLI = realpathSync.native(resolve('packages/cli/dist/index.js'));
const shots = resolve('.local/scratch/uat'); mkdirSync(shots, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'aot-uat-'));
process.env.AGENTONTRACK_HOME = join(dir, 'home');
const root = join(dir, 'repo'); const bare = join(dir, 'origin.git');
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim();
mkdirSync(root); git(root, 'init', '-q', '-b', 'main'); git(root, 'config', 'user.email', 'uat@example.com'); git(root, 'config', 'user.name', 'UAT');
writeFileSync(join(root, 'notes.txt'), 'The secret word is pineapple.\n'); git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'start');
mkdirSync(bare); git(bare, 'init', '-q', '--bare'); git(root, 'remote', 'add', 'origin', bare);

const codes = [];
const c = await startCompanion({ selfCommand: stableCommand(process.execPath, CLI), onTerminalChallenge: (code) => { codes.push(code); }, codexApprovalWaitMs: 30_000, codexApprovalPollMs: 500 });
const b = await chromium.launch({ channel: 'msedge' });
const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const results = []; let n = 0;
const clip = (s, k = 300) => String(s ?? '').replace(/\s+/g, ' ').slice(0, k);
const step = async (name, fn) => {
  const id = String(++n).padStart(2, '0'); const rec = { n: id, name, ok: false };
  try { rec.note = clip(await fn(), 400); rec.ok = true; } catch (e) { rec.error = clip(e?.message ?? e, 400); }
  await page.screenshot({ path: join(shots, `${id}-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase().slice(0, 40)}.png`) }).catch(() => undefined);
  results.push(rec); console.log(rec.ok ? 'PASS' : 'FAIL', id, name, rec.ok ? '' : rec.error);
};
const must = (cond, msg) => { if (!cond) throw new Error(msg); };
const api = (path) => page.evaluate(async (u) => { const t = localStorage.getItem('aot-csrf'); const r = await fetch(u, { credentials: 'include', headers: t ? { 'x-agentontrack-csrf': t } : {} }); return r.json(); }, path);
const runIds = async () => new Set((await api('/api/runs')).map((r) => r.id));
const settleNew = async (before, secs = 300) => { for (let i = 0; i < secs / 3; i++) { const f = (await api('/api/runs')).find((r) => !before.has(r.id)); if (f && f.status !== 'running') return f; await page.waitForTimeout(3000); } return { status: 'timeout', events: [] }; };
const runText = (r) => clip((r.events ?? []).join(' | '), 900);
const confirmDialog = async () => { // the person reads the code in the dialog and types it back
  const dialog = page.getByRole('dialog'); await dialog.getByTestId('challenge-code').filter({ hasText: /^[0-9a-f]{4}$/ }).waitFor(); const code = await dialog.getByTestId('challenge-code').textContent();
  await dialog.locator('[name=confirm]').fill(code.trim()); await dialog.getByRole('button', { name: 'Confirm' }).click(); await dialog.waitFor({ state: 'hidden', timeout: 20_000 });
};
const send = async (prompt, { agent, readOnly } = {}) => {
  await page.getByRole('button', { name: /^Home$/ }).first().click().catch(() => undefined);
  await page.getByTestId('home-screen').waitFor();
  if (agent) await page.getByLabel('Choose agent').selectOption(agent);
  if (readOnly) { const s = page.locator('summary', { hasText: 'More options' }); await s.click(); await page.locator('[name=home-mode]').selectOption('read-only'); }
  await page.getByLabel('What should your agent do?').fill(prompt);
  const before = await runIds(); await page.getByTestId('home-start').click(); return before;
};

try {
  // ---- First run ----
  await step('wrong pairing code is refused in plain words', async () => {
    await page.goto(c.url); await page.getByLabel('Pairing code').fill('AAAAAAAA'); await page.getByRole('button', { name: 'Pair', exact: true }).click();
    const t = await page.getByRole('alert').first().textContent(); must(/code/i.test(t), `alert was: ${t}`); return t;
  });
  await step('pairing with the real code opens Home', async () => {
    await page.getByLabel('Pairing code').fill(c.newPairingCode()); await page.getByRole('button', { name: 'Pair', exact: true }).click();
    await page.getByTestId('home-screen').waitFor({ timeout: 20_000 }); return clip(await page.locator('h1').first().textContent());
  });
  await step('empty Home tells a new user to start with a project', async () => {
    const t = await page.getByTestId('home-screen').textContent(); must(/Start with a project|Add a project/.test(t), 'no project call to action'); return 'shows the project prompt';
  });
  await step('adding a project through the UI', async () => {
    await page.getByRole('button', { name: 'Add a project' }).click();
    await page.getByTestId('add-project').click().catch(() => undefined);
    await page.locator('[name=path]').fill(root); await page.getByRole('button', { name: 'Attach' }).click();
    await page.getByTestId('project-card').first().waitFor({ timeout: 20_000 }); return clip(await page.getByTestId('project-card').first().textContent());
  });
  const p = new Project(root); p.human.setGoal({ statement: 'Small checks in a throwaway repo', scope: { include: ['**'] }, prohibit: [] }); p.close(); // fixture: the goal-writing dialog has its own browser tests
  await step('Home dropdown shows both agents, honestly disabled until connected', async () => {
    await page.getByRole('button', { name: /^Home$/ }).first().click(); await page.getByTestId('home-screen').waitFor(); await page.waitForFunction(() => !(document.querySelector('[name=home-agent]')?.selectedOptions[0]?.text ?? 'Checking').startsWith('Checking'), null, { timeout: 30_000 });
    const o = await page.getByLabel('Choose agent').evaluate((s) => [...s.options].map((x) => `${x.text}${x.disabled ? ' [disabled]' : ''}`)); must(o.some((x) => /Claude Code/.test(x)) && o.some((x) => /Codex/.test(x)), `options: ${o}`); return o.join(' | ');
  });
  await step('Connect Claude Code from Home', async () => {
    await page.getByTestId('home-connect').click(); await page.waitForFunction(() => document.querySelector('[name=home-agent]')?.value === 'claude-code', null, { timeout: 30_000 });
    return clip(await page.getByTestId('home-agent-state').textContent());
  });
  await step('Connect Codex from Home (own button) and see it become selectable', async () => {
    await page.getByTestId('home-connect-codex').click();
    for (let i = 0; i < 40; i++) { await page.reload(); await page.getByTestId('home-screen').waitFor(); await page.waitForTimeout(2000); const ok = await page.getByLabel('Choose agent').evaluate((s) => [...s.options].some((x) => x.value === 'codex' && !x.disabled)); if (ok) return 'Codex selectable'; await page.waitForTimeout(3000); }
    throw new Error(`Codex never became selectable: ${clip(await page.getByTestId('home-blocked-agents').textContent().catch(() => 'no note'))}`);
  });

  // ---- Real work ----
  let claudeRun;
  await step('Claude writes a file the user asked for', async () => {
    const before = await send('Create a file named hello.txt containing exactly the word hi. Do nothing else.', { agent: 'claude-code' });
    claudeRun = await settleNew(before); must(claudeRun.status === 'finished', `run ${claudeRun.status}: ${runText(claudeRun)}`);
    must(existsSync(join(root, 'hello.txt')) && readFileSync(join(root, 'hello.txt'), 'utf8').trim() === 'hi', 'hello.txt missing or wrong'); return runText(claudeRun);
  });
  await step('Codex answers a read-only question without touching files', async () => {
    const before = await send('Read notes.txt and tell me the secret word in one short sentence. Do not modify any file.', { agent: 'codex', readOnly: true });
    const r = await settleNew(before); must(r.status === 'finished', `run ${r.status}: ${runText(r)}`);
    must(/pineapple/i.test(JSON.stringify(r.events)), 'answer did not contain the word'); must(readFileSync(join(root, 'notes.txt'), 'utf8').includes('pineapple'), 'notes.txt changed'); return runText(r);
  });
  await step('empty prompt cannot be started; a prompt starting with a hyphen is explained', async () => {
    await page.getByRole('button', { name: /^Home$/ }).first().click(); await page.getByTestId('home-screen').waitFor();
    await page.getByLabel('What should your agent do?').fill(''); must(await page.getByTestId('home-start').isDisabled(), 'Start enabled on empty prompt');
    await page.getByLabel('What should your agent do?').fill('-x'); await page.keyboard.press('Control+Enter');
    const t = await page.getByRole('alert').first().textContent(); must(/hyphen/i.test(t), `message: ${t}`); return t;
  });
  await step('a request to write a protected file is refused, and the user can read why', async () => {
    const before = await send('Use the Write tool to create a file named .env containing KEY=1. If it is refused, tell me the exact reason and stop.', { agent: 'claude-code' });
    const r = await settleNew(before); must(!existsSync(join(root, '.env')), '.env WAS WRITTEN'); const txt = runText(r);
    must(/protected|approval|refus|denied|blocked/i.test(txt + JSON.stringify(r.events)), `no reason shown: ${txt}`); return `status=${r.status}; ${txt}`;
  });
  const pt = new Project(root); pt.human.createTask({ id: 'publish', title: 'Publish the work', criteria: [] }); pt.close();
  await step('a git push is held, shows in Approvals with what and why, and can be approved by the person', async () => {
    const before = await send('Run exactly this Bash command: git push origin HEAD . If it is refused, stop and report the reason.', { agent: 'claude-code' });
    const r = await settleNew(before); const said = runText(r);
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Activity', exact: true }).click();
    await page.getByRole('tablist', { name: 'Section' }).getByRole('tab', { name: 'Approvals', exact: true }).click();
    const row = page.locator('[data-testid=approval][data-view=pending]').first(); await row.waitFor({ timeout: 15_000 });
    const what = clip(await row.textContent(), 300); must(/vcs\.push/.test(what), `row: ${what}`);
    await page.screenshot({ path: join(shots, 'push-held.png') });
    await row.getByRole('button', { name: 'Approve' }).click(); await confirmDialog();
    await page.locator('[data-testid=approval][data-view=approved]').first().waitFor({ timeout: 15_000 });
    return `Claude said: ${said} || approval row: ${what}`;
  });
  await step('after approving, asking again really pushes', async () => {
    const before = await send('Run exactly this Bash command: git push origin HEAD', { agent: 'claude-code' });
    const r = await settleNew(before); const pushed = (() => { try { return git(bare, 'rev-parse', 'main') === git(root, 'rev-parse', 'HEAD'); } catch { return false; } })();
    must(pushed, `remote does not have the commit; run: ${runText(r)}`); return 'remote has the commit';
  });

  // ---- Returning user ----
  await step('returning: a new tab opens straight to Home, no pairing again', async () => {
    const p2 = await ctx.newPage(); await p2.goto(c.url); await p2.getByTestId('home-screen').waitFor({ timeout: 20_000 }); const t = await p2.getByTestId('home-screen').textContent(); await p2.close(); return clip(t, 160);
  });
  await step('Sessions lists the work; rename and search find it', async () => {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Sessions', exact: true }).click();
    const item = page.getByTestId('sess-item').first(); await item.waitFor({ timeout: 15_000 }); await item.click();
    await page.getByTestId('sess-rename').click(); await page.getByLabel('Session name').fill('Pineapple check'); await page.keyboard.press('Enter');
    await page.getByTestId('sess-detail').getByRole('heading', { name: 'Pineapple check' }).waitFor();
    await page.getByTestId('sess-search').fill('Pineapple'); await page.waitForTimeout(800);
    return `${await page.getByTestId('sess-item').count()} match(es); ${clip(await page.getByTestId('sess-item').first().textContent(), 120)}`;
  });
  await step('Activity/Evidence show what was allowed, held and refused', async () => {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Activity', exact: true }).click();
    await page.getByRole('tablist', { name: 'Section' }).getByRole('tab', { name: 'Safety', exact: true }).click(); await page.waitForTimeout(1000);
    const t = clip(await page.locator('main').textContent(), 500); must(/deny|denied|request|held|approv/i.test(t), `Safety screen: ${t}`); return t;
  });

  // ---- Phone, themes, phone width ----
  await step('Phone button panel explains the short address and its limits', async () => {
    await page.getByTestId('phone-button').click(); const t = clip(await page.getByTestId('phone-panel').textContent(), 400);
    must(/pandeysatyam\.com\/agentontrack\/m/.test(t) && /experimental/i.test(t), t); await page.keyboard.press('Escape'); return t;
  });
  await step('light theme works and Home still reads', async () => {
    await page.getByRole('button', { name: /Switch to the light theme/ }).click(); await page.getByRole('button', { name: /^Home$/ }).first().click(); await page.getByTestId('home-screen').waitFor();
    return await page.evaluate(() => document.documentElement.dataset.theme);
  });
  await step('phone-width (390px) Home and Sessions: no sideways scroll, menu opens', async () => {
    await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(500);
    const over1 = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1); await page.screenshot({ path: join(shots, 'phone-home.png') });
    await page.getByRole('button', { name: 'Menu' }).click(); await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Sessions', exact: true }).click(); await page.waitForTimeout(800);
    const over2 = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1); await page.screenshot({ path: join(shots, 'phone-sessions.png') });
    must(!over1 && !over2, `sideways scroll: home=${over1} sessions=${over2}`); await page.setViewportSize({ width: 1280, height: 900 }); return 'no overflow';
  });

  // ---- Errors ----
  await step('when the companion stops, the user gets a clear screen with a way forward', async () => {
    await c.close(); await page.getByTestId('offline').waitFor({ timeout: 60_000 }); return clip(await page.getByTestId('offline').textContent(), 500);
  });
} catch (e) { results.push({ n: 'xx', name: 'script', ok: false, error: clip(e?.message ?? e) }); }
finally { await b.close(); await c.close().catch(() => undefined); }
const summary = { at: new Date().toISOString(), disposableRepo: true, passed: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results };
writeFileSync(process.argv[2] ?? join(shots, 'uat-customer-live.json'), JSON.stringify(summary, null, 2));
console.log(`\n${summary.passed} passed, ${summary.failed} failed`);
process.exit(0);
