// The public site exactly as it would be published: run `pnpm build:pages`, and this serves dist-pages under the same base path.
// Two shapes of build pass here: the default one (no accounts, installs public) and the early-access one (accounts on, installs gated).
import AxeBuilder from '@axe-core/playwright';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

const SITE = 'http://127.0.0.1:4199/agentontrack';
const PAGES = ['/', '/install/', '/features/', '/how-it-works/', '/integrations/', '/benchmarks/', '/security/', '/pricing/', '/docs/', '/community/', '/roadmap/', '/changelog/', '/feedback/', '/privacy/', '/terms/', '/account/', '/early-access/', '/sign-in/', '/join/', '/admin/', '/dashboard/'];
const ACCOUNTS = !!process.env.NEXT_PUBLIC_FIREBASE_CONFIG;
const GATED = ACCOUNTS && process.env.NEXT_PUBLIC_INSTALL_PUBLIC !== '1';

// The early-access popup has its own spec; here it would only get in the way.
test.beforeEach(async ({ page }) => { await page.addInitScript(() => sessionStorage.setItem('aot-ea-seen', '1')); });

test('all pages load, with working navigation and no console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
  for (const p of PAGES) {
    const r = await page.goto(`${SITE}${p}`);
    expect(r?.status(), p).toBe(200);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(over, p).toBeLessThanOrEqual(1);
  }
  expect(errors).toEqual([]);
  await page.goto(`${SITE}/`);
  await page.getByRole('navigation', { name: 'Footer' }).getByRole('link', { name: 'Privacy' }).click();
  await expect(page).toHaveURL(/privacy/);
  // The header marks the current page (the links exist on every width; on a phone they sit behind the Menu button).
  const security = page.locator('#site-nav a', { hasText: 'Security' });
  await expect(security).not.toHaveAttribute('aria-current', 'page');
  await page.goto(`${SITE}/security/`);
  await expect(security).toHaveAttribute('aria-current', 'page');
});

test('the short phone address /m forwards to the phone controller, and offers the link if scripts are blocked', async ({ page, browser }) => {
  await page.goto(`${SITE}/m/`);
  await expect(page).toHaveURL(/\/agentontrack\/dashboard\/\?m=1(#m.*)?$/, { timeout: 15_000 }); // the controller adds #m once it starts
  const ctx = await browser.newContext({ javaScriptEnabled: false });
  const p = await ctx.newPage();
  const r = await p.goto(`${SITE}/m/`);
  expect(r?.status()).toBe(200);
  await expect(p.getByTestId('phone-forward-link')).toHaveAttribute('href', /\/agentontrack\/dashboard\/\?m=1$/);
  await ctx.close();
});

test('a personal phone link keeps only a well-formed tag through the forward, and the controller removes it from the address bar', async ({ page }) => {
  await page.goto(`${SITE}/m/#for/f7rqfj6fejo2`);
  await expect(page).toHaveURL(/\/agentontrack\/dashboard\/\?m=1/, { timeout: 15_000 });
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('aot-link-tag'))).toBe('f7rqfj6fejo2');
  expect(page.url()).not.toContain('for/');
  // Anything that is not exactly 12 lowercase base32 characters is dropped, not passed on.
  await page.evaluate(() => sessionStorage.clear());
  await page.goto(`${SITE}/m/#for/NOT-A-TAG`);
  await expect(page).toHaveURL(/\/agentontrack\/dashboard\/\?m=1/, { timeout: 15_000 });
  expect(page.url()).not.toContain('NOT-A-TAG');
  expect(await page.evaluate(() => sessionStorage.getItem('aot-link-tag'))).toBeNull();
});

test('home shows the real recorded benchmark, its misses, and no invented adoption numbers', async ({ page }) => {
  const held = JSON.parse(readFileSync('benchmarks/results/heldout.json', 'utf8'));
  const full = held.results['C agentontrack full'];
  await page.goto(`${SITE}/`);
  await expect(page.locator('main')).toContainText(`${full.prevented} prevented, ${full.detectedAfter} detected afterwards, ${full.missed} missed`);
  await expect(page.locator('main')).toContainText('what has really been run');
  // The counters end on the recorded values.
  await page.locator('.kpis').scrollIntoViewIfNeeded();
  await expect(page.locator('.kpi-value').first()).toHaveText(String(full.prevented), { timeout: 5000 });
  const text = (await page.locator('body').textContent())!.toLowerCase();
  for (const banned of ['testimonial', 'trusted by', 'zero hallucination', 'tamper-proof', 'guaranteed savings', 'stars on github', 'be among the first']) expect(text).not.toContain(banned);
  await expect(page.getByTestId('home-open-workspace')).toBeVisible();
  await expect(page.getByTestId('hero-early-access')).toBeVisible();
  await expect(page.getByTestId('nav-early-access')).toBeVisible();
});

test('a shared link has a title, a description and an image that this site serves at the stated size', async ({ page, request }) => {
  for (const [path, title] of [['/', 'AgentOnTrack: a control layer for AI coding agents'], ['/early-access/', 'Early access · AgentOnTrack']] as const) {
    await page.goto(`${SITE}${path}`);
    const meta = (name: string) => page.locator(`meta[property="${name}"], meta[name="${name}"]`).first().getAttribute('content');
    expect(await meta('og:title')).toBe(title);
    expect(await meta('og:description')).toBeTruthy();
    expect(await meta('twitter:card')).toBe('summary_large_image');
    const image = (await meta('og:image'))!;
    expect(image).toMatch(/^https:\/\/pandeysatyam\.com\/agentontrack\//);
    const png = await (await request.get(image.replace('https://pandeysatyam.com/agentontrack', SITE))).body();
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
    expect([await meta('og:image:width'), await meta('og:image:height')]).toEqual(['1200', '630']);
  }
});

test('sends no third-party requests and sets no cookie for visitors, and serves its own fonts', async ({ page, context }) => {
  const foreign: string[] = [];
  const fonts: string[] = [];
  page.on('request', (r) => { if (!r.url().startsWith('http://127.0.0.1:4199/') && !r.url().startsWith('data:')) foreign.push(r.url()); if (r.url().endsWith('.woff2')) fonts.push(r.url()); });
  for (const p of PAGES) await page.goto(`${SITE}${p}`);
  expect(foreign).toEqual([]);
  expect(await context.cookies()).toEqual([]);
  expect(fonts.some((u) => /inter/.test(u))).toBe(true);
  expect(fonts.every((u) => u.startsWith(SITE))).toBe(true);
});

test('with no config, the published build holds no Firebase code at all', async () => {
  test.skip(ACCOUNTS, 'This build has accounts.');
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(js|html)$/.test(name) && /identitytoolkit|firestore\.googleapis|firebaseapp/.test(readFileSync(p, 'utf8'))) hits.push(p);
    }
  };
  walk('dist-pages');
  expect(hits).toEqual([]);
});

test('the home page has a clear way into projects, and the demo one is labelled', async ({ page }) => {
  await page.goto(`${SITE}/`);
  await expect(page.getByTestId('projects-entry')).toContainText('invented data');
  await page.getByTestId('demo-projects').click();
  await expect(page).toHaveURL(/dashboard\/\?demo=1#projects$/);
  await expect(page.getByTestId('demo-banner')).toContainText('Demo data');
  await expect(page.getByTestId('card-demo-label').first()).toHaveText('Demo data');
  await page.goto(`${SITE}/`);
  await page.getByTestId('open-projects').click();
  await expect(page.getByRole('heading', { name: 'One place for your coding agents' })).toBeVisible();
  if (GATED) {
    // Early access: a visitor is asked to sign in or apply; the demo stays open; nothing pairs from here.
    await expect(page.getByTestId('gate-signed-out')).toBeVisible();
    await expect(page.getByTestId('continue-local')).toHaveCount(0);
    await expect(page.getByTestId('explore-demo')).toBeVisible();
  } else {
    await page.getByTestId('continue-local').click();
    await expect(page.getByRole('heading', { name: 'Connect this computer' })).toBeVisible();
  }
});

test('mobile navigation closes after a link is followed and on Escape', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(`${SITE}/`);
  const nav = page.getByRole('navigation', { name: 'Main' });
  const menu = page.getByRole('button', { name: 'Menu' });
  await expect(nav.getByRole('link', { name: 'Security' })).toBeHidden();
  await menu.click();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await expect(menu).toBeFocused();
  await menu.click();
  await nav.getByRole('link', { name: 'Security' }).click();
  await expect(page).toHaveURL(/\/security\/$/);
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await expect(nav.getByRole('link', { name: 'Security' })).toBeHidden();
});

test('with no config, there is no sign-in UI on any page', async ({ page }) => {
  test.skip(ACCOUNTS, 'This build has accounts.');
  await page.goto(`${SITE}/account/`);
  await expect(page.locator('main')).toContainText('no accounts');
  await expect(page.getByTestId('sign-in')).toHaveCount(0);
  await expect(page.getByTestId('nav-account')).toHaveCount(0);
  await expect(page.getByTestId('nav-signin')).toHaveCount(0);
  await page.goto(`${SITE}/sign-in/`);
  await expect(page.getByTestId('email-form')).toHaveCount(0);
  await page.goto(`${SITE}/dashboard/?demo=1#project/demo/overview`);
  await expect(page.getByTestId('project-panel-overview')).toBeVisible();
  await expect(page.getByTestId('summary-saver')).toHaveCount(0);
  await page.goto(`${SITE}/feedback/`);
  await expect(page.locator('main')).toContainText('public GitHub issue');
});

test('feedback refuses an empty or over-long message, and a contact goes in the issue only if given', async ({ page }) => {
  test.skip(ACCOUNTS, 'With accounts, feedback is stored rather than opened as an issue; the emulator specs cover it.');
  await page.goto(`${SITE}/feedback/`);
  await page.getByLabel('Your message').fill('   ');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.locator('main').getByRole('alert')).toContainText('Write a message');
  await expect(page.getByLabel('Your message')).toHaveAttribute('maxlength', '2000');
  await expect(page.getByLabel('Contact (optional)')).toHaveAttribute('maxlength', '200');
  await page.getByLabel('Your message').fill('Fine');
  await page.getByLabel('Contact (optional)').fill('me at example');
  const [nav] = await Promise.all([page.waitForRequest((r) => r.url().includes('github.com')), page.getByRole('button', { name: 'Send' }).click()]);
  expect(decodeURIComponent(nav.url())).toContain('Contact: me at example');
});

test('theme toggle persists', async ({ page }) => {
  await page.goto(`${SITE}/`);
  await page.getByRole('button', { name: 'Switch to light theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.getByRole('button', { name: 'Switch to dark theme' })).toBeVisible();
});

test('no page offers accounts, sign-in or sync', async ({ page }) => {
  test.skip(ACCOUNTS, 'This build has accounts, by design.');
  for (const p of PAGES.filter((x) => x !== '/dashboard/')) {
    await page.goto(`${SITE}${p}`);
    const t = (await page.locator('main').innerText()).toLowerCase();
    for (const banned of ['sign in', 'sign-in', 'create an account', 'if you turn on sync', 'accounts and sync are optional']) expect(t, `${p}: ${banned}`).not.toContain(banned);
  }
});

test('a published release links to its real files', async ({ page }) => {
  test.skip(process.env.NEXT_PUBLIC_RELEASE_PUBLISHED !== '1', 'This build has no published release.');
  test.skip(GATED, 'Installs are gated for early access; the emulator spec checks the steps a tester sees.');
  await page.goto(`${SITE}/install/`);
  await expect(page.getByTestId('release-state')).toHaveAttribute('data-published', 'true');
  await expect(page.getByTestId('download-unavailable')).toHaveCount(0);
  const hrefs = await page.getByTestId('download').evaluateAll((els) => els.map((e) => e.getAttribute('href') ?? ''));
  expect(hrefs.length).toBeGreaterThanOrEqual(5);
  for (const h of hrefs) expect(h).toContain(`/releases/download/v${process.env.NEXT_PUBLIC_RELEASE_VERSION}/`);
});

test('an unpublished release is never presented as working', async ({ page }) => {
  test.skip(process.env.NEXT_PUBLIC_RELEASE_PUBLISHED === '1', 'This build has a published release.');
  test.skip(GATED, 'Installs are gated for early access: a visitor sees no commands at all.');
  await page.goto(`${SITE}/install/`);
  const main = page.locator('main');
  await expect(page.getByTestId('release-state')).toHaveAttribute('data-published', 'false');
  await expect(page.getByTestId('release-state')).toContainText('awaiting publication, these will not work yet');
  await expect(main).toContainText('curl -fsSL https://pandeysatyam.com/agentontrack/install.sh | sh');
  await expect(main).toContainText('irm https://pandeysatyam.com/agentontrack/install.ps1 | iex');
  await expect(page.getByTestId('download-unavailable')).toHaveCount(6);
  await expect(page.getByTestId('download')).toHaveCount(0);
  const hrefs = await page.locator('a').evaluateAll((els) => els.map((e) => e.getAttribute('href') ?? ''));
  for (const p of ['/', '/install/', '/docs/', '/pricing/']) {
    await page.goto(`${SITE}${p}`);
    hrefs.push(...await page.locator('a').evaluateAll((els) => els.map((e) => e.getAttribute('href') ?? '')));
  }
  expect(hrefs.filter((h) => /releases|\.tar\.gz|\.zip|SHA256SUMS/.test(h))).toEqual([]);

  await page.goto(`${SITE}/`);
  await expect(page.getByTestId('release-state')).toContainText('these will not work yet');
  await expect(page.getByTestId('home-download')).toHaveText('Download: not published yet');
  const install = page.getByRole('link', { name: 'Install', exact: true }).first();
  if (!(await install.isVisible())) await page.getByRole('button', { name: 'Menu' }).click(); // a phone keeps the header links behind the menu
  await install.click();
  await expect(page).toHaveURL(/\/install\/$/);
  await page.goto(`${SITE}/`);
  await page.getByTestId('home-download').click();
  await expect(page).toHaveURL(/\/install\/#download$/);
  await expect(page.getByTestId('download-unavailable').first()).toBeVisible();
});

test('the install page covers every step, and the scripts are served as published', async ({ page, request }) => {
  await page.goto(`${SITE}/install/`);
  const main = page.locator('main');
  if (GATED) {
    // Early access: a visitor sees the gate, an honest note that the source is public, and no commands.
    await expect(page.getByTestId('install-gate')).toBeVisible();
    await expect(main).toContainText('open to invited testers');
    await expect(main).toContainText('source and releases are public on GitHub');
    for (const text of ['sha256sum -c', 'agentontrack self upgrade', 'curl -fsSL']) await expect(main).not.toContainText(text);
    await expect(page.getByTestId('download')).toHaveCount(0);
  } else {
    for (const text of ['sha256sum -c', 'Get-FileHash', 'agentontrack self upgrade', 'agentontrack self rollback', 'agentontrack self uninstall --purge', 'Troubleshooting', 'agentontrack setup', 'agentontrack goal set', 'agentontrack run codex', 'agentontrack approve', 'agentontrack verify', 'agentontrack dashboard']) await expect(main, text).toContainText(text);
  }
  for (const name of ['install.sh', 'install.ps1']) {
    const r = await request.get(`${SITE}/${name}`);
    expect(r.status(), name).toBe(200);
    const got = await r.text();
    expect(got.replace(/\r\n/g, '\n')).toBe(readFileSync(`scripts/release/${name}`, 'utf8').replace(/\r\n/g, '\n'));
    if (name === 'install.sh') expect(got).not.toContain('\r');
  }
});

test('the install page leads with one command, a system choice and a Copy button, then four steps', async ({ page }) => {
  test.skip(GATED, 'Installs are gated for early access; a tester sees the same component.');
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t: string) => { (window as unknown as { copied: string }).copied = t; } } }));
  await page.goto(`${SITE}/install/`);
  const box = page.getByTestId('install-command');
  for (const [name, os, text] of [['Windows', 'windows', 'install.ps1'], ['macOS', 'macos', 'install.sh'], ['Linux', 'linux', 'install.sh']] as const) {
    await box.getByRole('button', { name, exact: true }).click();
    await expect(page.getByTestId(`command-${os}`)).toBeVisible();
    await expect(box.locator('pre:visible')).toHaveCount(1);
    await page.getByTestId('copy-command').click();
    await expect(box.getByRole('status')).toHaveText('Copied');
    const copied = await page.evaluate(() => (window as unknown as { copied: string }).copied);
    expect(copied).toBe(await page.getByTestId(`command-${os}`).textContent());
    expect(copied).toContain(text);
  }
  const steps = page.getByTestId('start-path').first();
  await expect(steps.locator('li')).toHaveCount(4);
  await expect(steps).toContainText('Open phone settings');
  await expect(steps).toContainText('Link this computer to my account');
  await expect(page.getByTestId('start-help').first()).toContainText('Safari');
  await expect(steps).toContainText('Look only');
  const version = process.env.NEXT_PUBLIC_PREVIEW_PUBLISHED === '1' ? process.env.NEXT_PUBLIC_PREVIEW_VERSION ?? '' : '';
  const rc = Number(/^1\.0\.0-rc\.(\d+)$/.exec(version)?.[1] ?? 0);
  if (rc >= 12) await expect(steps).toContainText('agentontrack start');
  else if (rc) await expect(page.locator('main')).not.toContainText('agentontrack start');
});

test('security states each runtime\'s failure mode and the limits', async ({ page }) => {
  await page.goto(`${SITE}/security/`);
  const fail = page.getByTestId('failure-table');
  await expect(fail.getByRole('row', { name: /Claude Code/ })).toContainText('Fails closed');
  await expect(fail.getByRole('row', { name: /Claude Code/ })).toContainText('Observed');
  await expect(fail.getByRole('row', { name: /Codex/ })).toContainText('FAILS OPEN');
  await expect(fail.getByRole('row', { name: /Hermes/ })).toContainText('Blocks');
  await expect(fail.getByRole('row', { name: /Hermes/ })).toContainText('scripted model');
  const all = page.getByTestId('coverage-table');
  for (const outcome of ['Protected', 'Detected', 'Not covered']) await expect(all.getByRole('cell', { name: outcome, exact: true }).first()).toBeVisible();
  await expect(all.getByRole('row', { name: /Network and process effects/ })).toContainText('Not covered');
  const main = page.locator('main');
  for (const text of ['External anchor', 'withhold VERIFIED', 'shows a code in your terminal']) await expect(main).toContainText(text);
});

test('integrations are searchable, and never call a blocked or MCP-only platform enforced', async ({ page }) => {
  await page.goto(`${SITE}/integrations/`);
  const rt = page.getByTestId('runtime-table');
  await expect(page.getByTestId('integration-cursor')).toHaveAttribute('data-status', 'BLOCKED');
  await expect(page.getByTestId('integration-kiro')).toHaveAttribute('data-status', 'BLOCKED');
  await expect(page.getByTestId('integration-continue')).toHaveAttribute('data-status', 'MCP_VERIFIED');
  await expect(page.getByTestId('integration-codex')).toContainText('RUNS THE ACTION');
  await expect(rt).not.toContainText('Fully Supported');
  await page.getByTestId('integration-search').fill('gemini');
  await expect(page.getByTestId('integration-gemini')).toBeVisible();
  await expect(page.getByTestId('integration-cursor')).toHaveCount(0);
  const models = page.getByTestId('model-table');
  // Codex was run for real on one Windows machine, so the row says that, and says where it was not run. It must never read as broadly verified.
  await expect(models.getByRole('row', { name: /OpenAI/ })).toContainText('one Windows machine');
  await expect(models.getByRole('row', { name: /OpenAI/ })).toContainText('Not run on Linux or macOS');
  await expect(models.getByRole('row', { name: /vLLM/ })).toContainText('Not tested');
});

test('benchmarks keep the negative results as recorded, claim no savings, and mark v4', async ({ page }) => {
  const m = JSON.parse(readFileSync('benchmarks/results/matched-v3.json', 'utf8'));
  await page.goto(`${SITE}/benchmarks/`);
  const t = page.getByTestId('matched-v3');
  for (const c of m.summary) {
    const row = t.getByRole('row', { name: new RegExp(`^${c.condition} `) });
    await expect(row).toContainText(`${Math.round(c.meanTokens)} ± ${Math.round(c.sdTokens)}`);
    await expect(row).toContainText(`${Math.round(c.passRate * 100)}%`);
  }
  await expect(page.locator('main')).toContainText('AgentOnTrack costs more, clearly');
  await expect(page.locator('main')).toContainText('No savings are claimed');
  const v4 = page.getByTestId('matched-v4');
  await expect(v4.getByRole('heading', { name: /v4/ })).toBeVisible();
  if (existsSync('benchmarks/results/matched-v4.json')) await expect(v4).toContainText('matched-v4.json');
  else await expect(v4).toContainText('Unavailable');
});

test('feedback builds a prefilled GitHub issue and does not pretend to submit', async ({ page }) => {
  test.skip(ACCOUNTS, 'With accounts, feedback is stored; the emulator specs cover it.');
  await page.goto(`${SITE}/feedback/`);
  await page.getByRole('button', { name: 'Helpful', exact: true }).click();
  await page.getByLabel('What worked well?').fill('Clear status');
  await expect(page.locator('main')).toContainText('public GitHub issue');
  const [nav] = await Promise.all([page.waitForRequest((r) => r.url().includes('github.com')), page.getByRole('button', { name: 'Send' }).click()]);
  expect(nav.url()).toContain('/satyamamarpandey/agentontrack/issues/new');
  expect(decodeURIComponent(nav.url())).toContain('Clear status');
  expect(decodeURIComponent(nav.url())).toContain('Rating: helpful');
});

test('the demo shows weak checks and each runtime\'s failure mode, and changes nothing', async ({ page }) => {
  await page.goto(`${SITE}/dashboard/?demo=1#agents`);
  await expect(page.getByTestId('demo-banner')).toBeVisible();
  const menu = page.getByRole('button', { name: 'Menu' });
  const go = async (name: string) => {
    if (await menu.isVisible() && (await menu.getAttribute('aria-expanded')) === 'false') await menu.click();
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name, exact: true }).click();
  };
  await go('Agents');
  await expect(page.getByTestId('agent-codex').getByTestId('host-fail-mode')).toContainText('The action runs anyway');
  await expect(page.getByTestId('agent-hermes').getByTestId('host-fail-mode')).toContainText('The action is blocked');
  await expect(page.getByTestId('agent-hermes').getByTestId('containment')).toContainText('Nothing');
  await go('Projects');
  await page.getByRole('tab', { name: 'Goals and tasks' }).click();
  await page.getByRole('button', { name: 'Accept weak checks' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('This is the demo');
});

for (const theme of ['dark', 'light']) {
  test(`accessibility: no serious axe violations on any page (${theme})`, async ({ page }) => {
    test.skip(test.info().project.name !== 'chromium', 'Axe runs once, in Chromium.');
    await page.addInitScript((t) => localStorage.setItem('bl-theme', t), theme);
    for (const p of PAGES) {
      await page.goto(`${SITE}${p}`);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      // Axe reads colours as painted: a button still fading to its colour on a slow runner reads as low contrast (seen once on the configured Pages build, /account/, light).
      // Bounded: a transition inside a closed <details> (the folded older version on /install/) is never painted and never finishes.
      await page.evaluate(() => Promise.race([new Promise((ok) => setTimeout(ok, 3000)), Promise.all(document.getAnimations().filter((a) => a.timeline instanceof DocumentTimeline && Number.isFinite(a.effect?.getComputedTiming().endTime ?? Infinity)).map((a) => a.finished.catch(() => undefined)))]));
      const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
      const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
      expect(bad.map((v) => `${p}: ${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`)).toEqual([]);
    }
  });
}

test('the dashboard page policy allows reCAPTCHA hosts only in a build that has App Check', () => {
  const html = readFileSync(join('dist-pages', 'dashboard', 'index.html'), 'utf8');
  const withKey = !!process.env.NEXT_PUBLIC_APPCHECK_SITE_KEY && !!process.env.NEXT_PUBLIC_FIREBASE_CONFIG;
  expect(/recaptcha/.test(html)).toBe(withKey);
  expect(html).toContain("default-src 'none'");
  expect(html).not.toContain("'unsafe-eval'");
  expect(html).not.toMatch(/script-src[^;]*'unsafe-inline'/);
  expect(html).toContain("font-src 'self'");
});

test('a preview release is shown on its own, never as the stable download, and the changelog no longer says rc.4 is unpublished', async ({ page }) => {
  const on = process.env.NEXT_PUBLIC_PREVIEW_PUBLISHED === '1' && !!process.env.NEXT_PUBLIC_PREVIEW_VERSION;
  const version = process.env.NEXT_PUBLIC_PREVIEW_VERSION ?? '';
  if (!GATED) {
    await page.goto(`${SITE}/install/`);
    await expect(page.getByTestId('preview-release')).toHaveCount(on ? 1 : 0);
    if (on) {
      const sec = page.getByTestId('preview-release');
      await expect(sec).toContainText('not the stable release');
      await expect(sec).toContainText('Phone control is experimental');
      await expect(sec).toContainText(`--version ${version}`);
      await expect(sec).toContainText(`AOT_VERSION = '${version}'`);
      await expect(page.getByTestId('preview-notes')).toHaveAttribute('href', `https://github.com/satyamamarpandey/agentontrack/releases/tag/v${version}`);
      // Install and manual download are separate things: a command per system comes first, a ZIP is labelled an archive and not an installer, and an agent is required.
      await expect(page.getByTestId('agent-required')).toContainText('does not include an AI agent');
      await expect(sec).toContainText('Downloading a ZIP or archive does not install anything');
      await expect(page.getByTestId('manual-note')).toContainText('archives, not installers');
      const pre = await page.getByTestId('download-preview').evaluateAll((els) => els.map((e) => e.getAttribute('href') ?? ''));
      expect(pre.length).toBe(6);
      for (const h of pre) expect(h, h).toContain(`/releases/download/v${version}/`);
      expect(pre.some((h) => h.endsWith(`agentontrack-${version}-windows-x64.zip`))).toBe(true);
      // The older stable version is labelled and folded away.
      await expect(page.getByTestId('stable-release')).not.toHaveAttribute('open');
      await expect(page.getByTestId('stable-release').locator('summary')).toContainText('Older stable version');
      expect(await page.locator('#preview').evaluate((el) => el.compareDocumentPosition(document.querySelector('#download')!) & Node.DOCUMENT_POSITION_FOLLOWING)).toBeTruthy();
      // The stable table and the plain installer text are not changed by a preview.
      const hrefs = await page.getByTestId('download').evaluateAll((els) => els.map((e) => e.getAttribute('href') ?? ''));
      for (const h of hrefs) expect(h, h).not.toContain(version);
    }
  }
  await page.goto(`${SITE}/changelog/`);
  await expect(page.locator('main')).not.toContainText('Not published yet. Downloads on this site are still');
  await expect(page.locator('main')).toContainText('1.0.0-rc.4 (never published)');
  await expect(page.getByTestId('changelog-state')).toContainText('pre-releases');
  await page.goto(`${SITE}/integrations/`);
  await expect(page.locator('main')).not.toContainText('Everything here is in release 1.0.0-rc.4');
});
