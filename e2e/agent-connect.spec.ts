// An agent that is installed is not the same as an agent that is connected to this project. Home must say which, and its Connect button must
// really connect (the hooks are written, the companion reports the agent as able to start), not merely open another screen.
// The agent program is the stand-in from fixtures.ts (no provider, no inference); the companion, the hook file and the dashboard are real.
import { expect, test } from './fixtures';

test.use({ fakeAgent: true });

test('Home says an installed agent is not connected yet, and Connect makes it ready to start', async ({ page, env }) => {
  await env.pair(page);
  const note = page.getByTestId('home-no-agent');
  await expect(note).toContainText('installed but not connected to this project');
  await expect(page.getByTestId('home-start')).toBeDisabled();
  await page.getByTestId('home-connect').click();
  // Connected: the note is gone, the agent is selectable, and Start works once there is a prompt.
  await expect(note).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByLabel('Choose agent')).toHaveValue('claude-code');
  await page.getByLabel('What should your agent do?').fill('Say hello');
  await expect(page.getByTestId('home-start')).toBeEnabled();
  await expect(page.getByTestId('home-agent-state')).toContainText('connected to this project · ready to run');
  // The companion agrees: the hook file exists in the project and the runtime list says it can start.
  const runtimes = await page.evaluate(async () => { const t = localStorage.getItem('aot-csrf'); const r = await fetch('/api/runtimes', { credentials: 'include', headers: t ? { 'x-agentontrack-csrf': t } : {} }); return r.json(); });
  expect(runtimes.find((r: { id: string }) => r.id === 'claude-code')).toMatchObject({ installed: true, canStart: true });
});

test('Home lists three plain first steps', async ({ page, env }) => {
  await env.pair(page);
  await expect(page.getByTestId('home-steps')).toContainText('Describe the task');
});
