// What AgentOnTrack really sees for each agent in this project: installed, signed in, connected (hooks), able to start, and the models discovery lists.
// Starts a short-lived companion on 47633 the way the CLI does, pairs through the real page, and asks the real endpoints. Read-only unless --connect-codex.
//   node scripts/uat/agent-status.mjs [--connect-codex]       needs PLAYWRIGHT_BROWSERS_PATH=.pw-browsers and built packages
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const load = (p) => import(pathToFileURL(resolve(p)).href);
const { startCompanion } = await load('packages/companion/dist/index.js');
const { stableCommand } = await load('packages/cli/dist/self.js');
const selfCommand = stableCommand(process.execPath, realpathSync.native(resolve('packages/cli/dist/index.js')));
const c = await startCompanion({ root: resolve('.'), port: 47633, selfCommand });
const base = c.url.replace(/\/$/, '');
const browser = await chromium.launch();
const result = {};
try {
  const page = await (await browser.newContext()).newPage();
  await page.goto(base + '/');
  await page.getByLabel('Pairing code').fill(c.newPairingCode());
  await page.getByRole('button', { name: 'Pair', exact: true }).click();
  await page.getByTestId('home-screen').waitFor({ timeout: 30000 });
  const call = (method, path) => page.evaluate(async ([m, u]) => { const t = localStorage.getItem('aot-csrf'); const r = await fetch(u, { method: m, credentials: 'include', headers: { ...(t ? { 'x-agentontrack-csrf': t } : {}), ...(m === 'POST' ? { 'content-type': 'application/json' } : {}) }, ...(m === 'POST' ? { body: '{}' } : {}) }); const text = await r.text(); try { return { status: r.status, body: JSON.parse(text) }; } catch { return { status: r.status, body: text.slice(0, 300) }; } }, [method, path]);
  const pick = (rt) => rt.body.filter((r) => ['claude-code', 'codex'].includes(r.id)).map(({ id, installed, authenticated, authMode, canStart, reason }) => ({ id, installed, authenticated, authMode, canStart, reason }));
  result.before = pick(await call('GET', '/api/runtimes'));
  if (process.argv.includes('--connect-codex')) {
    result.connect = await call('POST', '/api/agents/codex/connect');
    await new Promise((ok) => setTimeout(ok, 1500));
    result.after = pick(await call('GET', '/api/runtimes'));
  }
  const d = await call('GET', '/api/discovery');
  result.discovery = { status: d.status, agents: d.body.agents, models: (d.body.models ?? []).map((m) => `${m.agent}:${m.id} (${m.source ?? ''}${m.entitlement ? ', ' + m.entitlement : ''})`), note: d.body.note };
} finally { await browser.close(); await c.close(); }
console.log(JSON.stringify(result, null, 1));
