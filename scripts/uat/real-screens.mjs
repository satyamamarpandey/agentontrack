// Screenshots of the REAL dashboard (real companion on this machine, real project registry), one screen at a time, by clicking the navigation.
// Read-only: nothing is started, connected or changed. It starts its own short-lived companion on 47632 the way the CLI does (same self command),
// so the hook-trust check sees the same thing the person's own companion sees.
//   node scripts/uat/real-screens.mjs [outDir]       needs PLAYWRIGHT_BROWSERS_PATH=.pw-browsers and built packages
import { createHash } from 'node:crypto';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const root = resolve('.');
const out = resolve(process.argv[2] ?? 'docs/uat/real-ui-screens');
mkdirSync(out, { recursive: true });
const load = (p) => import(pathToFileURL(resolve(p)).href);
const { startCompanion } = await load('packages/companion/dist/index.js');
const { stableCommand } = await load('packages/cli/dist/self.js');
const selfCommand = stableCommand(process.execPath, realpathSync.native(resolve('packages/cli/dist/index.js')));
const c = await startCompanion({ root, port: 47632, selfCommand });
const base = c.url.replace(/\/$/, '');
const report = { url: base, runtimes: null, projects: null, sessions: null, screens: [], duplicates: [], overflow: [], errors: [] };
const NAV = [['home', 'Home', /what are you working on/i], ['projects', 'Projects', /my projects/i], ['sessions', 'Sessions', /sessions/i], ['agents', 'Agents', /agents/i], ['workspace', 'Workspace', null]];
const browser = await chromium.launch();
try {
  for (const [device, width, height] of [['desktop', 1440, 900], ['tablet', 820, 1100], ['phone', 390, 844]]) {
    const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => report.errors.push(`${device}: ${e.message}`));
    await page.goto(base + '/');
    await page.getByLabel('Pairing code').fill(c.newPairingCode());
    await page.getByRole('button', { name: 'Pair', exact: true }).click();
    await page.getByTestId('home-screen').waitFor({ timeout: 30000 });
    if (device === 'desktop') {
      const get = (p) => page.evaluate(async (u) => { const t = localStorage.getItem('aot-csrf'); const r = await fetch(u, { credentials: 'include', headers: t ? { 'x-agentontrack-csrf': t } : {} }); return r.ok ? r.json() : { status: r.status }; }, p);
      const rt = await get('/api/runtimes');
      report.runtimes = Array.isArray(rt) ? rt.map((r) => ({ id: r.id, installed: r.installed, authenticated: r.authenticated, canStart: r.canStart, reason: r.reason })) : rt;
      const pr = await get('/api/projects');
      report.projects = (pr.projects ?? pr ?? []).map?.((p) => ({ name: p.name, missing: !!p.missing }));
      const ss = await get('/api/agent-sessions?archived=1');
      report.sessions = (ss.sessions ?? []).length;
    }
    const seen = new Map();
    for (const [key, label, h1] of NAV) {
      const menu = page.getByRole('button', { name: 'Menu' });
      if (await menu.isVisible().catch(() => false)) { if ((await menu.getAttribute('aria-expanded')) === 'false') await menu.click(); }
      await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: label, exact: true }).click();
      await page.waitForTimeout(900);
      const heading = (await page.getByRole('heading', { level: 1 }).first().textContent().catch(() => '')) ?? '';
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (over > 0) report.overflow.push(`${key} ${device} +${over}px`);
      const file = `${device}-${key}.png`;
      const buf = await page.screenshot({ path: join(out, file), fullPage: true });
      const digest = createHash('sha256').update(buf).digest('hex').slice(0, 12);
      if (seen.has(digest)) report.duplicates.push(`${file} is identical to ${seen.get(digest)}`); else seen.set(digest, file);
      report.screens.push({ file, heading: heading.trim(), expected: h1 ? h1.test(heading) : null });
    }
    await ctx.close();
  }
} finally { await browser.close(); await c.close(); }
writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 1));
console.log(JSON.stringify({ runtimes: report.runtimes, projects: report.projects, sessions: report.sessions, duplicates: report.duplicates, overflow: report.overflow, errors: report.errors.slice(0, 5), headings: report.screens.map((s) => `${s.file}: "${s.heading}"`) }, null, 1));
