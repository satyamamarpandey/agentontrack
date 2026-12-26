// Folders from the phone (docs/product/REMOTE_FOLDERS.md): a computer with NO project, a folder allowed at the computer, and two isolated folders opened and worked in from the phone,
// against the Firebase EMULATORS and a REAL companion, set up as phone-voice-limits.spec.ts is. The agent is a fake script that runs the hook the companion installed, so no model is
// used. What this does not prove: a real Firebase project, a real phone, a real agent, or that isolation is a sandbox (it is not).
// Run like phone.spec.ts: under `firebase emulators:exec`, on a site built with the demo config and AOT_FIREBASE_EMULATORS=1.
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { devices, expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { startCompanion, type Companion } from '../packages/companion/dist/index.js';
import { loadRegistry } from '../packages/core/dist/index.js';
import { grantMembership } from './emulator-helpers';

const ORIGIN = 'http://127.0.0.1:4199';
const SITE = `${ORIGIN}/agentontrack`;
const EMAIL = 'folders-owner@example.com';
const VIEW = { width: 390, height: 844 };

test.skip(!process.env.FIREBASE_AUTH_EMULATOR_HOST, 'Needs the Firebase emulators, and a site built for them.');
test.describe.configure({ mode: 'serial' });

// A run runs the folder's own installed hook, the way Claude Code would, once to read a file in the folder and once to read one outside it, says what the hook answered,
// and then stays until the test makes the gate file.
const fakeAgent = (gate: string, outside: string) => `
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
const session_id = 'fake-' + process.pid + '-0123456789';
const out = (o) => console.log(JSON.stringify(o));
const say = (text) => out({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
out({ type: 'system', subtype: 'init', model: 'fake', session_id });
const hook = JSON.parse(readFileSync(join(process.cwd(), '.claude', 'settings.local.json'), 'utf8')).hooks.PreToolUse[0].hooks[0].command;
const read = (file_path) => spawnSync(hook, { shell: true, encoding: 'utf8', input: JSON.stringify({ session_id, cwd: process.cwd(), hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path } }) });
const answer = (r) => { try { const h = JSON.parse(r.stdout).hookSpecificOutput; return h.permissionDecision === 'deny' ? 'REFUSED ' + h.permissionDecisionReason : h.permissionDecision; } catch { return r.status === 0 && !r.stdout.trim() ? 'allowed' : 'BROKEN ' + r.status + ' ' + r.stdout + r.stderr; } };
say('inside: ' + answer(read(join(process.cwd(), 'own.txt'))));
say('outside: ' + answer(read(${JSON.stringify(outside)})));
const t = setInterval(() => { if (existsSync(${JSON.stringify(gate)})) { clearInterval(t); out({ type: 'result', subtype: 'success', session_id, total_cost_usd: 0, duration_ms: 5, duration_api_ms: 3, num_turns: 1, usage: { input_tokens: 1, output_tokens: 1 } }); } }, 100);
`;

async function signIn(page: Page) {
  await page.goto(`${SITE}/account/`);
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.getByTestId('sign-in').click()]);
  await expect(async () => {
    await popup.getByText('Add new account').click({ timeout: 3000 });
    await expect(popup.locator('#email-input')).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 30_000 });
  await popup.locator('#email-input').fill(EMAIL);
  await popup.locator('#display-name-input').fill('Folders Owner');
  await popup.locator('#sign-in').click();
  await expect(page.getByTestId('signed-in')).toBeVisible({ timeout: 20_000 });
  await grantMembership(EMAIL);
  await page.reload();
  await expect(page.getByTestId('access-status')).toContainText('Active tester', { timeout: 20_000 });
}

let dir = ''; let drive = ''; let gate = '';
let c: Companion;
const codes: string[] = [];
let desktop: BrowserContext; let phone: BrowserContext; let dpage: Page; let ppage: Page;
const phoneUrl = `${SITE}/dashboard/?m=1`;

/** Nothing on the page is wider than the phone. */
async function noOverflow(page: Page) {
  const wide = await page.evaluate((w) => [...document.querySelectorAll('body *')]
    .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && (r.right > w + 0.5 || r.left < -0.5); })
    .map((el) => `${el.tagName}.${el.getAttribute('class') ?? ''} ${Math.round(el.getBoundingClientRect().right)}`).slice(0, 5), VIEW.width);
  expect(wide).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(VIEW.width);
}

/** Every control on the screen is at least 44 px each way. A checkbox is measured with its label, which is what is pressed. */
async function bigTargets(page: Page) {
  const small = await page.evaluate(() => [...document.querySelectorAll('.m-app :is(button, a[href], input, select, textarea, summary)')]
    .map((el) => (el.matches('input[type=checkbox], input[type=radio]') ? el.closest('label') ?? el : el))
    .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && (r.height < 43.5 || r.width < 43.5); })
    .map((el) => { const r = el.getBoundingClientRect(); return `${el.tagName}.${el.getAttribute('class') ?? ''} "${(el.textContent ?? '').trim().slice(0, 30)}" ${Math.round(r.width)}x${Math.round(r.height)}`; }));
  expect(small).toEqual([]);
}
async function fits(shot: string) {
  await noOverflow(ppage);
  await bigTargets(ppage);
  await ppage.screenshot({ path: `test-results/phone-screens/${shot}.png`, fullPage: true });
}

const row = (name: string) => ppage.getByTestId('m-folder').filter({ has: ppage.getByText(name, { exact: true }) });

/** From an opened folder, starts a claude session with the fake agent. */
async function startSession(prompt: string) {
  await expect(ppage.getByTestId('m-new-agent')).toHaveValue('claude-code', { timeout: 40_000 });
  await ppage.getByTestId('m-new-prompt').fill(prompt);
  await expect(ppage.getByTestId('m-new-send')).toBeEnabled({ timeout: 40_000 });
  await ppage.getByTestId('m-new-send').click();
  await expect(ppage.getByTestId('m-new-started')).toBeVisible({ timeout: 60_000 });
}

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  dir = mkdtempSync(join(tmpdir(), 'aot-folders-'));
  // The folder given to the phone is not in the system temporary folder: that is under AppData (or /var), which the folder rules refuse.
  mkdirSync(resolve('test-results'), { recursive: true });
  drive = realpathSync.native(mkdtempSync(join(resolve('test-results'), 'phone-folders-')));
  for (const n of ['work/notes', 'work/node_modules', 'work/.ssh', '.ssh', 'node_modules']) mkdirSync(join(drive, n), { recursive: true });
  writeFileSync(join(drive, 'work', 'private.txt'), 'not for the other folders');
  gate = join(dir, 'gate');
  writeFileSync(join(dir, 'fake-claude.mjs'), fakeAgent(gate, join(drive, 'work', 'private.txt')));
  process.env.AGENTONTRACK_HOME = join(dir, 'home');
  mkdirSync(join(dir, 'home'));
  writeFileSync(join(dir, 'home', 'settings.json'), JSON.stringify({ allowMobileExecution: true }));
  c = await startCompanion({
    allowedOrigins: [ORIGIN], claudeCommand: [process.execPath, join(dir, 'fake-claude.mjs')], detectedAuthMode: () => 'subscription',
    onTerminalChallenge: (code) => { codes.push(code); },
    remote: { emulators: { auth: 'http://127.0.0.1:9099', firestoreHost: '127.0.0.1', firestorePort: 8080 }, snapshotEveryMs: 1000, heartbeatEveryMs: 2000 },
  });
  desktop = await browser.newContext({ ...devices['Desktop Chrome'] });
  phone = await browser.newContext({ ...devices['Pixel 7'], viewport: VIEW });
  dpage = await desktop.newPage(); ppage = await phone.newPage();
});
test.afterAll(async () => {
  if (gate) writeFileSync(gate, '');
  await desktop?.close(); await phone?.close(); await c?.close();
  for (const d of [dir, drive]) if (d) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test('setup: a computer with no project allows a folder with the code, is linked, and a phone is approved to CONTROL it', async () => {
  expect(loadRegistry()).toEqual([]);
  await signIn(dpage);
  await dpage.goto(`${SITE}/dashboard/?connect=1`);
  await dpage.getByLabel('Companion port').or(dpage.getByText('This computer uses a different port')).first().waitFor();
  if (!(await dpage.getByLabel('Companion port').isVisible())) await dpage.getByText('This computer uses a different port').click();
  await dpage.getByLabel('Companion port').fill(String(c.port));
  await dpage.getByTestId('retry').click();
  await expect(dpage.getByTestId('probe-status')).toContainText('Found', { timeout: 20_000 });
  await dpage.getByLabel('Pairing code').fill(c.newPairingCode());
  await dpage.getByRole('button', { name: 'Pair', exact: true }).click();
  await dpage.addLocatorHandler(dpage.getByTestId('terminal-code-dialog'), async (d) => {
    await d.getByLabel('Code from your terminal').fill(codes.at(-1)!);
    await d.getByRole('button', { name: 'Confirm' }).click();
  });
  await dpage.getByRole('button', { name: 'Settings', exact: true }).first().click();
  const dialog = dpage.locator('[role=dialog]:not([data-testid=terminal-code-dialog])');
  await expect(dpage.getByTestId('fa-none')).toBeVisible({ timeout: 20_000 });
  await dpage.getByTestId('fa-path').fill(drive);
  await dpage.getByTestId('fa-add').click();
  const asked = codes.length;
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  await expect(dpage.getByTestId('folder-access').locator('li code')).toHaveText(drive, { timeout: 20_000 });
  expect(codes.length).toBeGreaterThan(asked);
  await dpage.getByTestId('phone-link').click();
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  await expect(dpage.getByTestId('phone-state')).toContainText('Online', { timeout: 40_000 });

  await signIn(ppage);
  await ppage.goto(phoneUrl);
  const card = ppage.locator('[data-testid^=m-computer-]').first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card.getByTestId('m-connect').click();
  await card.getByTestId('m-match').click();
  await expect(card.getByTestId('m-waiting')).toBeVisible({ timeout: 20_000 });
  const fp = (await card.getByTestId('m-phone-fp').textContent())!.trim();
  await expect(dpage.getByTestId('phone-pending')).toContainText(fp, { timeout: 30_000 });
  const approve = dpage.locator('[data-testid^=trust-]').first();
  const did = ((await approve.getAttribute('data-testid')) ?? '').replace('trust-', '');
  await dpage.locator(`select[name="level-${did}"]`).selectOption('control');
  await approve.click();
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  await expect(dpage.getByTestId('phone-devices')).toContainText(fp.slice(0, 4), { timeout: 20_000 });
  await expect(ppage.getByTestId('m-open')).toBeVisible({ timeout: 30_000 });
});

test('folders: the tree, a new folder, two isolated sessions at once, a refusal that is seen, and one stopped', async () => {
  test.setTimeout(180_000);
  await ppage.goto(phoneUrl);
  await ppage.getByTestId('m-open').click();
  await ppage.getByTestId('m-nav_folders').click();
  await expect(ppage.getByTestId('m-root')).toContainText('phone-folders-', { timeout: 40_000 });
  await fits('folders-roots');
  await ppage.getByTestId('m-root').click();
  await expect(row('work')).toBeVisible({ timeout: 40_000 });
  await ppage.getByRole('button', { name: 'Expand work' }).click();
  await expect(row('notes')).toBeVisible({ timeout: 40_000 });
  await expect(ppage.getByTestId('m-folder')).toHaveText(['work', 'notes']); // no .ssh and no node_modules, at either level, and no file
  await fits('folders-tree');

  await ppage.getByTestId('m-folder-name').fill('alpha');
  await ppage.getByTestId('m-folder-create').click();
  await expect(ppage.getByTestId('m-here').locator('h2')).toHaveText('alpha', { timeout: 40_000 });
  expect(existsSync(join(drive, 'alpha'))).toBe(true);
  await fits('folders-new');
  await ppage.getByTestId('m-open-folder').click();
  await expect(ppage.getByTestId('m-isolation')).toContainText('refused files outside this folder', { timeout: 40_000 });
  await startSession('first session');
  await fits('folders-first-started');

  // A second folder, made and opened while the first session is still running.
  await ppage.getByRole('button', { name: 'Back', exact: true }).click();
  await ppage.getByRole('navigation', { name: 'Folder path' }).getByRole('button', { name: /^phone-folders-/ }).click();
  await ppage.getByTestId('m-folder-name').fill('beta');
  await ppage.getByTestId('m-folder-create').click();
  await expect(ppage.getByTestId('m-here').locator('h2')).toHaveText('beta', { timeout: 40_000 });
  await ppage.getByTestId('m-open-folder').click();
  await expect(ppage.getByTestId('m-isolation')).toBeVisible({ timeout: 40_000 });
  await startSession('second session');
  expect(loadRegistry().map((p) => p.name).sort()).toEqual(['alpha', 'beta']);

  await ppage.getByTestId('m-nav_running').click();
  const running = ppage.getByTestId('m-running');
  const of = (name: string) => running.filter({ has: ppage.locator('b.m-name', { hasText: name }) });
  await expect(async () => {
    await ppage.getByTestId('m-running-refresh').click();
    await expect(running).toHaveCount(2, { timeout: 5000 });
    for (const name of ['alpha', 'beta']) {
      await expect(of(name)).toHaveAttribute('data-status', 'running', { timeout: 1000 });
      await expect(of(name).locator('pre')).toContainText('inside: allowed', { timeout: 1000 });
      await expect(of(name).locator('pre')).toContainText('outside: REFUSED', { timeout: 1000 });
    }
  }).toPass({ timeout: 90_000 });
  await fits('folders-running');

  await of('alpha').getByTestId('m-stop-run').click();
  await expect(ppage.getByTestId('m-result')).toContainText('Stopped in alpha.', { timeout: 40_000 });
  await expect(async () => {
    await ppage.getByTestId('m-running-refresh').click();
    await expect(running).toHaveCount(1, { timeout: 5000 });
  }).toPass({ timeout: 40_000 });
  await expect(of('beta')).toHaveAttribute('data-status', 'running');
  await fits('folders-stopped');
});
