// Everyone's personal phone link, against the Firebase EMULATORS (never a real project). The link is `/m/#for/<tag>`; the tag is a hash of the account id computed in the browser.
// What this proves: a member sees their own link after sign-up and it forwards to the phone controller; the controller recognises its owner, warns anyone else, ignores junk,
// keeps the tag out of every request, and a stranger who opens the link gets nothing of the owner's. What it does NOT prove: a physical phone, in-app browsers, or a real Firebase project.
import { createHash } from 'node:crypto';
import { devices, expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { googlePopupSignIn, grantMembership, uidOf } from './emulator-helpers';

const ORIGIN = 'http://127.0.0.1:4199';
const SITE = `${ORIGIN}/agentontrack`;
const ADA = 'ada-phone@example.com';
const BOB = 'bob-phone@example.com';

test.skip(!process.env.FIREBASE_AUTH_EMULATOR_HOST, 'Needs the Firebase emulators, and a site built for them.');
test.describe.configure({ mode: 'serial' });

/** The same tag, computed independently with Node's crypto (the page uses the browser's). */
const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
const tagOf = (uid: string) => {
  const d = createHash('sha256').update(`agentontrack/phone-link/v1:${uid}`).digest();
  let bits = ''; for (const b of d.subarray(0, 8)) bits += b.toString(2).padStart(8, '0');
  let out = ''; for (let i = 0; i < 12; i++) out += B32[parseInt(bits.slice(i * 5, i * 5 + 5), 2)];
  return out;
};

const contexts: BrowserContext[] = [];
async function person(browser: Browser, email: string, name: string, kind: 'desktop' | 'phone'): Promise<{ page: Page; ctx: BrowserContext }> {
  const ctx = await browser.newContext(kind === 'phone' ? { ...devices['Pixel 7'] } : { ...devices['Desktop Chrome'] });
  contexts.push(ctx);
  const page = await ctx.newPage();
  await page.goto(`${SITE}/account/`);
  await googlePopupSignIn(page, email, name);
  await expect(page.getByTestId('signed-in').or(page.getByTestId('m-who'))).toBeVisible({ timeout: 30_000 });
  return { page, ctx };
}
test.afterAll(async () => { for (const c of contexts) await c.close().catch(() => undefined); });

let adaUid = ''; let adaLink = '';

test('a member sees their own phone link on the account page, and nothing in it names them', async ({ browser }) => {
  const { page } = await person(browser, ADA, 'Ada Lovelace', 'desktop');
  adaUid = await grantMembership(ADA);
  await page.reload();
  await expect(page.getByTestId('access-status')).toContainText('Active tester', { timeout: 20_000 });
  const card = page.getByTestId('phone-link-card');
  await expect(card).toBeVisible();
  await expect(page.getByTestId('phone-link-experimental')).toHaveText('experimental');
  adaLink = (await page.getByTestId('phone-link-url').textContent())!.trim();
  expect(adaLink).toBe(`${SITE}/m/#for/${tagOf(adaUid)}`);
  expect(adaLink).not.toContain(adaUid);
  expect(adaLink.toLowerCase()).not.toContain('ada');
  expect(adaLink).not.toContain('@');
  await page.reload();
  await expect(page.getByTestId('phone-link-url')).toHaveText(adaLink);
});

test('the owner opens the link on a phone: it forwards to the controller, recognises them, and the tag never leaves the browser', async ({ browser }) => {
  const { page } = await person(browser, ADA, 'Ada Lovelace', 'phone');
  const urls: string[] = [];
  page.on('request', (r) => urls.push(r.url()));
  await page.goto(adaLink);
  await expect(page).toHaveURL(/\/dashboard\/\?m=1/, { timeout: 20_000 });
  await expect(page.getByTestId('m-personal')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('m-wrong-account')).toHaveCount(0);
  // The fragment is gone from the address bar and was never part of a request.
  expect(page.url()).not.toContain('#for/');
  expect(urls.filter((u) => u.includes(tagOf(adaUid)))).toEqual([]);
});

test('someone else opening the link is warned, sees nothing of the owner, and can sign out or carry on as themselves', async ({ browser }) => {
  const { page } = await person(browser, BOB, 'Bob Stranger', 'phone');
  await grantMembership(BOB);
  await page.goto(adaLink);
  await expect(page.getByTestId('m-wrong-account')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('m-wrong-account')).toContainText('different account');
  await expect(page.getByTestId('m-presence')).toHaveCount(0);
  await expect(page.getByText('Ada')).toHaveCount(0);
  await page.getByTestId('m-wrong-continue').click();
  await expect(page.getByText('No computer is linked yet')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('m-personal')).toHaveCount(0);
  // Signing out from the warning leaves the sign-in card.
  await page.goto(adaLink);
  await expect(page.getByTestId('m-wrong-account')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('m-wrong-signout').click();
  await expect(page.getByTestId('m-signin')).toBeVisible();
});

test('a malformed fragment is ignored: no warning, no personal note, the ordinary controller', async ({ browser }) => {
  const { page } = await person(browser, BOB, 'Bob Stranger', 'phone');
  for (const bad of ['#for/NOTATAG', '#for/f7rqfj6fejo1', '#for/../../etc', '#for/aaaaaaaaaaaa&x=1']) {
    await page.goto(`${SITE}/m/${bad}`);
    await expect(page).toHaveURL(/\/dashboard\/\?m=1/, { timeout: 20_000 });
    await expect(page.getByRole('heading', { name: 'Your computers' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('m-wrong-account')).toHaveCount(0);
    await expect(page.getByTestId('m-personal')).toHaveCount(0);
  }
});

test('signed out, the link shows only the sign-in card', async ({ browser }) => {
  const ctx = await browser.newContext({ ...devices['Pixel 7'] });
  contexts.push(ctx);
  const page = await ctx.newPage();
  await page.goto(adaLink);
  await expect(page.getByTestId('m-signin')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('m-computer-fp')).toHaveCount(0);
  await expect(page.getByTestId('m-personal')).toHaveCount(0);
});

test('signing in from the phone (the account page with ?next=mobile) carries an active member on to the controller', async ({ browser }) => {
  const ctx = await browser.newContext({ ...devices['Pixel 7'] });
  contexts.push(ctx);
  const page = await ctx.newPage();
  await page.goto(`${SITE}/account/?next=mobile`);
  await googlePopupSignIn(page, ADA, 'Ada Lovelace');
  await expect(page).toHaveURL(/\/dashboard\/\?m=1/, { timeout: 30_000 });
  await expect(page.getByTestId('m-personal')).toBeVisible({ timeout: 30_000 });
  expect(await uidOf(ADA)).toBe(adaUid);
});
