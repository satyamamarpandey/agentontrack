// The agent catalog, against the real companion. What is "installed" is whatever this machine really has, so these tests
// check what must hold either way: every platform listed, official install links, honest support levels, and no Run control without a real runtime.
import { confirmDialog, expect, go, test } from './fixtures';

/** The Agents screen shows only agents found on this computer once a coding agent is found. Tests that look at the whole catalog show all of it first. */
const showAll = async (page: import('@playwright/test').Page) => { const only = page.getByTestId('agents-found-only'); await only.check(); await only.uncheck(); }; // an explicit choice, so an agent found a moment later does not narrow the list again

const EXPECTED = ['Claude Code', 'Codex', 'Hermes', 'Cursor', 'GitHub Copilot CLI', 'Gemini CLI', 'Antigravity CLI', 'Qwen Code', 'Goose', 'Kimi Code CLI', 'Mistral Vibe', 'Junie CLI', 'Auggie CLI', 'OpenCode', 'Cline', 'Kiro', 'Continue', 'Devin for Terminal', 'VS Code and compatible editors', 'Ollama', 'LM Studio', 'llama.cpp', 'vLLM', 'Perplexity'];

test('the catalog lists every platform, each with an official link and an honest support level', async ({ page, env }) => {
  await env.pair(page);
  await go(page, 'Agents');
  await showAll(page);
  const cards = page.locator('[data-testid^=agent-]:is(article)');
  await expect(cards).toHaveCount(EXPECTED.length);
  for (const name of EXPECTED) await expect(page.getByRole('heading', { level: 2, name: new RegExp(`^${name.replaceAll('.', '[.]').replaceAll('+', '[+]')}`) })).toBeVisible();
  // Every link out is the maker's own https page, opened in a new tab without handing over the opener.
  for (const a of await page.locator('[data-testid^=agent-] a[href^=http]').all()) {
    await expect(a).toHaveAttribute('href', /^https:\/\//);
    await expect(a).toHaveAttribute('target', '_blank');
    await expect(a).toHaveAttribute('rel', /noopener/);
  }
  // Support levels come from the test record and are never upgraded.
  await expect(page.getByTestId('agent-claude-code').getByTestId('agent-support')).toHaveText('Native hooks, verified');
  await expect(page.getByTestId('agent-cursor').getByTestId('agent-support')).toHaveText('Not tested');
  await expect(page.getByTestId('agent-continue').getByTestId('agent-support')).toHaveText('MCP only');
  await expect(page.getByTestId('agent-antigravity').getByTestId('agent-start-test')).toHaveText('Start not tested');
  await expect(page.getByTestId('agent-antigravity')).toContainText('We have never run it');
  await expect(page.getByTestId('agent-kimi').getByTestId('agent-start-test')).toHaveText('Start tested up to sign-in');
  await expect(page.getByTestId('agent-antigravity').getByRole('button', { name: 'Connect' })).toHaveCount(0);
});

test('search and groups narrow the list, and an agent that is not here offers Install, not a fake Connect', async ({ page, env }) => {
  await env.pair(page);
  await go(page, 'Agents');
  await showAll(page);
  await page.getByTestId('agent-search').fill('gem');
  await expect(page.getByTestId('agent-gemini')).toBeVisible();
  await expect(page.getByTestId('agent-codex')).toHaveCount(0);
  await page.getByTestId('agent-search').fill('');
  await page.getByRole('button', { name: 'Local models' }).click();
  for (const id of ['ollama', 'lmstudio', 'llamacpp', 'vllm']) await expect(page.getByTestId(`agent-${id}`)).toBeVisible();
  await expect(page.getByTestId('agent-codex')).toHaveCount(0);
  await page.getByRole('button', { name: 'All', exact: true }).click();
  // Hermes is not installed on the test machine: Install links to its maker, and Connect is unavailable.
  const hermes = page.getByTestId('agent-hermes');
  await expect(hermes).toHaveAttribute('data-state', 'missing');
  await expect(hermes.getByTestId('agent-install')).toHaveAttribute('href', 'https://github.com/NousResearch/hermes-agent');
  await expect(hermes.getByRole('button', { name: 'Connect' })).toBeDisabled();
  await expect(hermes).toContainText('was not found on this computer');
  await expect(hermes).toContainText('Can start once installed and connected');
});

test('a model server is configured by testing its address, and is never called an agent', async ({ page, env }) => {
  await env.pair(page);
  await go(page, 'Agents');
  await showAll(page);
  const card = page.getByTestId('agent-ollama');
  await expect(card).toContainText('A model server is not an agent');
  await card.getByRole('button', { name: 'Configure' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Address it listens on')).toHaveValue('http://127.0.0.1:11434');
  await dialog.getByLabel('Address it listens on').fill('http://127.0.0.1:1');
  await dialog.getByRole('button', { name: 'Test the address' }).click();
  await expect(dialog.getByTestId('probe')).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
});

test('the workspace offers no Run control for an agent that cannot start, and says why', async ({ page, env }) => {
  await env.pair(page);
  await go(page, 'Workspace');
  await page.getByRole('tab', { name: 'Agent', exact: true }).click();
  await expect(page.getByTestId('ws-run')).toBeDisabled();
  await expect(page.getByTestId('run-note')).toContainText(/Claude Code|No agent can be started/);
  // Codex is listed, but only as unavailable: it cannot be chosen.
  await expect.poll(() => page.locator('select[name=runtime] option[value=codex]').evaluate((o) => (o as HTMLOptionElement).disabled)).toBe(true);
});

test('the top of Agents says plainly which coding agent is ready, and the full catalog is one click away', async ({ page, env }) => {
  await env.pair(page);
  await go(page, 'Agents');
  const ready = page.getByTestId('agent-ready');
  await expect(ready).toBeVisible();
  await expect(ready).toContainText('Claude Code');
  await expect(ready).toContainText('Codex');
  // Installed, signed in, connected and able to run are separate facts: an agent that is not installed shows only the first.
  for (const id of ['claude-code', 'codex']) await expect(page.getByTestId(`ready-${id}`)).toContainText(/Installed|Not installed/);
  // Any other agent has a row only when it is on this computer.
  await expect(page.getByTestId('ready-hermes')).toHaveCount(0);
  // Whatever this machine has, the whole catalog can be shown, and shows every one.
  await showAll(page);
  await expect(page.locator('[data-testid^=agent-]:is(article)')).toHaveCount(EXPECTED.length);
});

test('an agent of your own is added with a confirmation, connected knowingly, and removed', async ({ page, env }) => {
  await env.pair(page);
  await go(page, 'Agents');
  await page.getByTestId('own-agent-add').click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Name').fill('Helper');
  await form.getByLabel('Command that starts it').fill('node helper.mjs');
  await form.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('dialog')).toContainText('node helper.mjs');
  await confirmDialog(page);
  const card = page.getByTestId('agent-own-helper');
  await expect(card).toHaveAttribute('data-state', 'installed');
  await expect(card.getByTestId('agent-support')).toHaveText('Not tested by us');
  await expect(card.getByTestId('agent-gate')).toContainText('Its own requests for permission only');
  await card.getByRole('button', { name: 'Connect' }).click();
  await expect(page.getByRole('dialog')).toContainText('The action may already have happened');
  await confirmDialog(page);
  await expect(card).toHaveAttribute('data-state', 'connected');
  await card.getByRole('button', { name: 'Remove' }).click();
  await confirmDialog(page);
  await expect(card).toHaveCount(0);
});
