// A visitor on a phone (390x844) walks the public site: home, install, features, the short phone address, every navigation link, and a missing page. Screenshots go to .local/scratch/uat.
import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const SITE = 'http://127.0.0.1:4199/agentontrack';
// The Pages workflow runs this file against the published build, which has accounts; the ordinary CI build has none.
const ACCOUNTS = !!process.env.NEXT_PUBLIC_FIREBASE_CONFIG;
const SHOTS = '.local/scratch/uat';
mkdirSync(SHOTS, { recursive: true });
test.use({ viewport: { width: 390, height: 844 } });
test.beforeEach(async ({ page }) => { await page.addInitScript(() => sessionStorage.setItem('aot-ea-seen', '1')); });

const noSideways = (page: import('@playwright/test').Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

test('home, install and features read well on a phone and never scroll sideways', async ({ page }) => {
  await page.goto(`${SITE}/`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('One workspace for your AI coding agents');
  expect(await noSideways(page)).toBe(true);
  // From the visitor's seat: the headline must be on screen without scrolling, once the entrance animation has run.
  const h1 = page.getByRole('heading', { level: 1 });
  await expect.poll(async () => { const b = await h1.boundingBox(); return b ? b.y + b.height : 99999; }, { timeout: 5000 }).toBeLessThan(844);
  await expect.poll(() => h1.evaluate((e) => Number(getComputedStyle(e).opacity)), { timeout: 5000 }).toBeGreaterThan(0.9);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SHOTS}/01-site-home.png`, fullPage: false });
  for (const [path, h1, shot] of [['/install/', 'Install AgentOnTrack', '02-install'], ['/features/', 'Features', '03-features']] as const) {
    await page.goto(`${SITE}${path}`);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(h1);
    expect(await noSideways(page), path).toBe(true);
    await page.screenshot({ path: `${SHOTS}/${shot}.png` });
  }
});

test('the short phone address forwards, and says what comes next: sign in, or why phone control is off in a build without accounts', async ({ page }) => {
  await page.goto(`${SITE}/m/`);
  await expect(page).toHaveURL(/\/dashboard\/\?m=1/, { timeout: 15_000 });
  if (ACCOUNTS) await expect(page.getByRole('link', { name: /sign in/i }).or(page.getByRole('button', { name: /sign in/i })).first()).toBeVisible({ timeout: 15_000 });
  else await expect(page.getByText('Phone access is not switched on')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/04-m.png` });
});

test('every navigation and footer link on a phone returns a page, and a missing page is a real 404 page', async ({ page, request }) => {
  await page.goto(`${SITE}/`);
  const menu = page.getByRole('button', { name: 'Menu' });
  if (await menu.isVisible()) await menu.click();
  const hrefs = await page.locator('#site-nav a, nav[aria-label="Footer"] a').evaluateAll((as) => [...new Set(as.map((a) => (a as HTMLAnchorElement).href))]);
  expect(hrefs.length).toBeGreaterThan(8);
  const bad: string[] = [];
  for (const h of hrefs) {
    if (!h.startsWith('http://127.0.0.1:4199')) continue; // external links are not fetched
    const r = await request.get(h);
    if (r.status() !== 200) bad.push(`${r.status()} ${h}`);
  }
  expect(bad).toEqual([]);
  const missing = await page.goto(`${SITE}/definitely-not-a-page/`);
  expect(missing?.status()).toBe(404);
  await expect(page.getByTestId('not-found')).toBeVisible(); // a themed page with ways back, not a bare default
  await page.screenshot({ path: `${SHOTS}/05-404.png` });
});
