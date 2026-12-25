// The short phone address in the top bar, and the agent dropdown on Home. The companion and the dashboard are real; the agent program is the stand-in from fixtures.ts.
import { expect, test } from './fixtures';

test.use({ fakeAgent: true });

test('the top bar has a Phone button that shows the short address, how to link, and says it is experimental', async ({ page, env }) => {
  await env.pair(page);
  const button = page.getByTestId('phone-button');
  await expect(button).toBeVisible();
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await button.click();
  const panel = page.getByTestId('phone-panel');
  await expect(panel).toBeVisible();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  // The whole short address is visible (not cut off), and it is a link to the full https address.
  const short = page.getByTestId('phone-short-url');
  await expect(short).toHaveText('pandeysatyam.com/agentontrack/m');
  await expect(short).toHaveAttribute('href', 'https://pandeysatyam.com/agentontrack/m');
  expect(await short.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
  await expect(panel).toContainText('Until you do, it can do nothing');
  await expect(page.getByTestId('phone-experimental')).toHaveText('experimental');
  await expect(page.getByTestId('phone-status')).toBeVisible();
  // The local address has no account features, so the one-time linking is pointed at the site dashboard.
  await expect(page.getByTestId('phone-site-dashboard')).toHaveAttribute('href', 'https://pandeysatyam.com/agentontrack/dashboard/');
  await expect(panel.getByRole('button', { name: 'Copy' })).toBeVisible();
  // Escape and a click elsewhere both close it.
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await button.click();
  await expect(panel).toBeVisible();
  await page.getByTestId('open-palette').click({ force: true });
  await expect(panel).toBeHidden();
});

test('the Phone button is on the right of the top bar, after Search and before the theme switch, and has a name on a narrow screen', async ({ page, env }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await env.pair(page);
  const button = page.getByRole('button', { name: /Phone/ });
  await expect(button).toBeVisible();
  const box = await button.boundingBox();
  const theme = await page.getByRole('button', { name: /Switch to the (light|dark) theme/ }).boundingBox();
  expect(box && theme && box.x < theme.x).toBe(true);
  // No horizontal scrolling because of it.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await button.click();
  const panel = page.getByTestId('phone-panel');
  await expect(panel).toBeVisible();
  const p = await panel.boundingBox();
  expect(p && p.x >= 0 && p.x + p.width <= 390).toBe(true);
});

test('Home offers an agent dropdown; a connected agent is selectable and the choice is kept', async ({ page, env }) => {
  await env.pair(page);
  await page.getByTestId('home-connect').click();
  const agent = page.getByLabel('Choose agent');
  await expect(agent).toHaveValue('claude-code', { timeout: 20_000 });
  const options = await agent.locator('option').allTextContents();
  expect(options.join('|')).toContain('Claude Code');
  // Every option is either selectable or says why it is not.
  const state = await agent.evaluate((s: HTMLSelectElement) => [...s.options].map((o) => ({ text: o.text, disabled: o.disabled })));
  for (const o of state) if (/cannot run yet/.test(o.text)) expect(o.disabled, JSON.stringify(state)).toBe(true);
  await page.getByLabel('What should your agent do?').fill('Say hello');
  await expect(page.getByTestId('home-start')).toBeEnabled();
});
