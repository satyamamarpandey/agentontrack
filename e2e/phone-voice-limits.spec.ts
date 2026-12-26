// Dictated prompts, usage limits, the queue and the notification card on the phone (docs/product/VOICE_LIMITS_AUTOSTART.md), against the Firebase EMULATORS and a REAL companion,
// set up as phone-new-session.spec.ts is. The agent is a fake script, and speech recognition and the notification permission are stubs: no model is used. What this does not prove:
// a real Firebase project, a real phone, a real microphone, a real usage limit or a delivered push message.
// Run like phone.spec.ts: under `firebase emulators:exec`, on a site built with the demo config and AOT_FIREBASE_EMULATORS=1.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { devices, expect, test, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { installHooks } from '../packages/adapters/dist/index.js';
import { startCompanion, type Companion } from '../packages/companion/dist/index.js';
import { Project, registerProject } from '../packages/core/dist/index.js';
import { grantMembership } from './emulator-helpers';

const ORIGIN = 'http://127.0.0.1:4199';
const SITE = `${ORIGIN}/agentontrack`;
const EMAIL = 'voice-limits-owner@example.com';
const VIEW = { width: 390, height: 844 };
const SPOKEN = 'um fix the the login crash';
const REFINED = 'Fix the login crash.';

test.skip(!process.env.FIREBASE_AUTH_EMULATOR_HOST, 'Needs the Firebase emulators, and a site built for them.');
test.describe.configure({ mode: 'serial' });

// A refine call (--no-session-persistence) is answered and counted. A run is recorded; one whose prompt says "hit the limit" is refused the way Claude Code reports it.
const fakeAgent = (refineLog: string) => `
import { randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
if (process.argv.includes('--no-session-persistence')) {
  process.stdin.resume();
  process.stdin.on('end', () => { appendFileSync(${JSON.stringify(refineLog)}, 'refine\\n'); console.log(${JSON.stringify(REFINED)}); });
} else {
  const session_id = randomUUID();
  const prompt = process.argv[process.argv.indexOf('-p') + 1] ?? '';
  appendFileSync('starts.log', JSON.stringify({ prompt }) + '\\n');
  console.log(JSON.stringify({ type: 'system', subtype: 'init', model: 'fake', session_id }));
  if (prompt.includes('hit the limit')) {
    console.log(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: Math.floor(Date.now() / 1000) + 3600 } }));
    console.log(JSON.stringify({ type: 'result', subtype: 'error', is_error: true, session_id, result: 'You hit your usage limit' }));
    process.exitCode = 1;
  } else console.log(JSON.stringify({ type: 'result', subtype: 'success', session_id, total_cost_usd: 0, duration_ms: 5, duration_api_ms: 3, num_turns: 1, usage: { input_tokens: 1, output_tokens: 1 } }));
}
`;

/** The browser's speech recognition, replaced: it "hears" one fixed sentence. */
const speechStub = (said: string) => {
  class Fake {
    onstart: (() => void) | null = null; onend: (() => void) | null = null; onerror: unknown = null;
    onresult: ((e: unknown) => void) | null = null;
    start() { setTimeout(() => { this.onstart?.(); this.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: said } }] }); this.onend?.(); }, 20); }
    stop() {} abort() {}
  }
  Object.assign(window, { SpeechRecognition: Fake, webkitSpeechRecognition: Fake });
};

async function signIn(page: Page) {
  await page.goto(`${SITE}/account/`);
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.getByTestId('sign-in').click()]);
  await expect(async () => {
    await popup.getByText('Add new account').click({ timeout: 3000 });
    await expect(popup.locator('#email-input')).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 30_000 });
  await popup.locator('#email-input').fill(EMAIL);
  await popup.locator('#display-name-input').fill('Voice Limits Owner');
  await popup.locator('#sign-in').click();
  await expect(page.getByTestId('signed-in')).toBeVisible({ timeout: 20_000 });
  await grantMembership(EMAIL);
  await page.reload();
  await expect(page.getByTestId('access-status')).toContainText('Active tester', { timeout: 20_000 });
}

let dir = ''; let root = ''; let id = ''; let refineLog = '';
let c: Companion;
const codes: string[] = [];
let desktop: BrowserContext; let phone: BrowserContext; let dpage: Page; let ppage: Page;
const phoneUrl = `${SITE}/dashboard/?m=1`;

const starts = (): string[] => {
  const f = join(root, 'starts.log');
  return existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => (JSON.parse(l) as { prompt: string }).prompt) : [];
};
const refines = () => (existsSync(refineLog) ? readFileSync(refineLog, 'utf8').split('\n').filter(Boolean).length : 0);
/** The owner's settings file, which the companion reads on every request. */
const phoneMayStart = (allow: boolean) => writeFileSync(join(dir, 'home', 'settings.json'), JSON.stringify({ allowMobileExecution: allow }));

/** Nothing on the page is wider than the phone. */
async function noOverflow(page: Page) {
  const wide = await page.evaluate((w) => [...document.querySelectorAll('body *')]
    .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && (r.right > w + 0.5 || r.left < -0.5); })
    .map((el) => `${el.tagName}.${el.getAttribute('class') ?? ''} ${Math.round(el.getBoundingClientRect().right)}`).slice(0, 5), VIEW.width);
  expect(wide).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(VIEW.width);
}

/** The whole element is inside the screen once scrolled to, and nothing covers it. */
async function onScreen(el: Locator) {
  await el.scrollIntoViewIfNeeded();
  await expect(el).toBeInViewport({ ratio: 0.99 });
  await el.click({ trial: true });
}

async function openProject() {
  await ppage.goto(phoneUrl);
  await ppage.getByTestId('m-open').click();
  await ppage.getByTestId(`m-project-${id}`).click();
  await expect(ppage.getByTestId('m-prompt')).toBeVisible({ timeout: 40_000 });
}

/** Sends a typed prompt from the project screen that the fake agent answers with a usage limit, and waits for the phone to show the record. */
async function hitTheLimit(prompt: string) {
  await ppage.getByTestId('m-prompt').fill(prompt);
  await expect(ppage.getByTestId('m-send')).toBeEnabled({ timeout: 40_000 });
  await ppage.getByTestId('m-send').click();
  await expect.poll(() => starts().filter((p) => p === prompt).length, { timeout: 60_000 }).toBe(1);
  await expect(ppage.getByTestId('m-limit')).toContainText('Resets ', { timeout: 40_000 });
}

async function queueTask(prompt: string) {
  await ppage.getByTestId('m-prompt').fill(prompt);
  await expect(ppage.getByTestId('m-queue-add')).toBeEnabled({ timeout: 40_000 });
  await ppage.getByTestId('m-queue-add').click();
  const item = ppage.getByTestId('m-queue-item').filter({ hasText: prompt });
  await expect(item).toHaveAttribute('data-state', 'waiting', { timeout: 40_000 });
  return item;
}

/** A datetime-local value, in this machine's time zone (the browser uses the same one). */
const localInput = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

async function setTime(hoursAhead: number) {
  const limit = ppage.getByTestId('m-limit');
  await limit.getByRole('button', { name: 'Change time' }).click();
  await limit.locator('input[type=datetime-local]').fill(localInput(Date.now() + hoursAhead * 3_600_000));
  await noOverflow(ppage);
  await limit.getByRole('button', { name: 'Set time' }).click();
}

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  dir = mkdtempSync(join(tmpdir(), 'aot-voice-'));
  root = join(dir, 'project-v'); refineLog = join(dir, 'refine.log');
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(dir, 'fake-claude.mjs'), fakeAgent(refineLog));
  process.env.AGENTONTRACK_HOME = join(dir, 'home');
  const seed = new Project(root); seed.human.setGoal({ statement: 'Fix the crash', scope: { include: ['**'] } }); seed.close();
  id = registerProject(root).id;
  phoneMayStart(true);
  installHooks('claude-code', root, 'agentontrack');
  c = await startCompanion({
    root, allowedOrigins: [ORIGIN], claudeCommand: [process.execPath, join(dir, 'fake-claude.mjs')], detectedAuthMode: () => 'subscription',
    onTerminalChallenge: (code) => { codes.push(code); },
    remote: { emulators: { auth: 'http://127.0.0.1:9099', firestoreHost: '127.0.0.1', firestorePort: 8080 }, snapshotEveryMs: 1000, heartbeatEveryMs: 2000 },
  });
  desktop = await browser.newContext({ ...devices['Desktop Chrome'] });
  phone = await browser.newContext({ ...devices['Pixel 7'], viewport: VIEW });
  await phone.addInitScript(speechStub, SPOKEN);
  dpage = await desktop.newPage(); ppage = await phone.newPage();
});
test.afterAll(async () => {
  await desktop?.close(); await phone?.close(); await c?.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

test('setup: the computer is linked, and a phone is approved to CONTROL it, at the computer', async () => {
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
  await dpage.getByTestId('phone-link').click();
  const dialog = dpage.locator('[role=dialog]:not([data-testid=terminal-code-dialog])');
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

test('a dictated prompt: the privacy notice fits the phone, the refined text is shown first, and only the second press starts one run', async () => {
  await ppage.goto(phoneUrl);
  await ppage.getByTestId('m-open').click();
  await ppage.getByTestId('m-new-session').click();
  await expect(ppage.getByTestId('m-new-agent')).toHaveValue('claude-code', { timeout: 40_000 });

  await ppage.getByRole('button', { name: 'Start dictation' }).click();
  const notice = ppage.getByRole('dialog', { name: 'Dictation privacy notice' });
  await expect(notice).toBeVisible();
  await onScreen(notice);
  await onScreen(notice.getByRole('button', { name: 'Accept' }));
  await onScreen(notice.getByRole('button', { name: 'Cancel' }));
  for (const name of ['Accept', 'Cancel']) expect((await notice.getByRole('button', { name }).boundingBox())!.height, name).toBeGreaterThanOrEqual(44);
  await noOverflow(ppage);
  await ppage.screenshot({ path: 'test-results/phone-screens/dictation-consent.png', fullPage: true });
  await notice.getByRole('button', { name: 'Accept' }).click();

  await expect(ppage.getByTestId('m-new-prompt')).toHaveValue(SPOKEN);
  await expect(ppage.getByTestId('m-new-send')).toBeEnabled({ timeout: 40_000 });
  await ppage.getByTestId('m-new-send').click();
  const review = ppage.getByTestId('refine-review');
  await expect(review.locator('textarea')).toHaveValue(REFINED, { timeout: 60_000 });
  await expect(review).toContainText(SPOKEN);
  await noOverflow(ppage);
  await ppage.screenshot({ path: 'test-results/phone-screens/refine-review.png', fullPage: true });
  expect(refines()).toBe(1);
  await ppage.waitForTimeout(3000);
  expect(starts()).toEqual([]);
  await expect(ppage.getByTestId('m-new-started')).toHaveCount(0);

  await ppage.getByTestId('refine-send-refined').click();
  await expect(ppage.getByTestId('m-new-started')).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => starts().length, { timeout: 60_000 }).toBe(1);
  await ppage.waitForTimeout(3000);
  expect(starts()).toEqual([REFINED]);
});

test('after a limit: the reset time is shown and can be changed, and a queued task can be cancelled or started now', async () => {
  await openProject();
  await hitTheLimit('first run, hit the limit');

  await setTime(3);
  await expect(ppage.getByTestId('m-result')).toContainText('Reset time set.', { timeout: 40_000 });
  await expect(ppage.getByTestId('m-limit')).toContainText('Time set by you.', { timeout: 40_000 });
  await expect(ppage.getByTestId('m-limit')).toContainText(/in (2 h 5\d min|3 h 0 min)/);

  const cancelled = await queueTask('queued then cancelled');
  await noOverflow(ppage);
  await ppage.screenshot({ path: 'test-results/phone-screens/limits-queue.png', fullPage: true });
  await cancelled.getByTestId('m-queue-cancel').click();
  await expect(ppage.getByTestId('m-result')).toContainText('Cancelled.', { timeout: 40_000 });
  await expect(cancelled).toHaveCount(0, { timeout: 40_000 });

  const item = await queueTask('queued then started');
  await ppage.waitForTimeout(1500);
  expect(starts()).not.toContain('queued then started');
  await item.getByTestId('m-queue-start').click();
  await expect.poll(() => starts().filter((p) => p === 'queued then started').length, { timeout: 60_000 }).toBe(1);
  // A started task loses its prompt on the computer, so it is found by its state from here on.
  await expect(ppage.locator('[data-testid=m-queue-item][data-state=started]')).toHaveCount(1, { timeout: 40_000 });
  expect(starts()).not.toContain('queued then cancelled');
});

test('when the phone may not start agents, starting a queued task and changing the limit time are refused in words', async () => {
  phoneMayStart(true);
  await openProject();
  await hitTheLimit('second run, hit the limit');
  phoneMayStart(false);
  const item = await queueTask('queued while phone is off');
  const before = starts().length;

  await item.getByTestId('m-queue-start').click();
  await expect(ppage.getByTestId('m-result')).toContainText('Starting agents from a phone is off on this computer.', { timeout: 40_000 });
  await noOverflow(ppage);
  await expect(item).toHaveAttribute('data-state', 'waiting');

  await openProject(); // so the next message is not the last one left on screen
  await setTime(5);
  await expect(ppage.getByTestId('m-result')).toContainText('Starting agents from a phone is off on this computer.', { timeout: 40_000 });
  await expect(ppage.getByTestId('m-limit')).not.toContainText('Time set by you.');
  expect(starts()).toHaveLength(before);
});

test('the notification card renders, and says plainly when the browser has blocked notifications or cannot receive them', async () => {
  const cases = [
    { name: 'default', script: () => Object.defineProperty(Notification, 'permission', { get: () => 'default' }) },
    { name: 'denied', script: () => Object.defineProperty(Notification, 'permission', { get: () => 'denied' }), says: 'Notifications are blocked for this site.' },
    { name: 'unsupported', script: () => { delete (window as { PushManager?: unknown }).PushManager; }, says: 'This browser cannot receive notifications from this page.' },
  ];
  for (const k of cases) {
    const page = await phone.newPage();
    await page.addInitScript(k.script);
    await page.goto(phoneUrl);
    await page.getByTestId('m-open').click();
    const card = page.getByTestId('m-notify');
    await expect(card).toContainText('Notify me when a limit resets', { timeout: 40_000 });
    if (k.says) {
      await expect(card.getByTestId('m-notify-unavailable')).toContainText(k.says);
      await expect(card.getByRole('button')).toHaveCount(0);
    } else await expect(card.getByTestId('m-notify-on')).toBeEnabled({ timeout: 40_000 }); // the service worker is up and the computer gave its key
    await card.scrollIntoViewIfNeeded();
    await noOverflow(page);
    await page.screenshot({ path: `test-results/phone-screens/notify-${k.name}.png`, fullPage: true });
    // The same card on a project's More tab.
    await page.getByTestId(`m-project-${id}`).click();
    await page.getByTestId('m-tab-more').click();
    await expect(page.getByTestId('m-notify')).toBeVisible({ timeout: 40_000 });
    await noOverflow(page);
    await page.close();
  }
});
