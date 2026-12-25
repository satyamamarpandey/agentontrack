// What AgentOnTrack does about MCP servers Codex has loaded. The "codex" here is a script that behaves like the real one (codex-cli 0.171.0) did on 2026-11-20/21:
// `mcp list --json` lists servers; `-c mcp_servers.NAME.enabled=false` switches a configuration-file server off, but Codex rejects it for a server a plugin defines;
// `--disable plugins` removes every plugin-defined server for the run.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkCodexTools, codexToolsRefusal, CODEX_RUN_DISABLES } from '../src/codex-tools.js';

const FAKE = `
const args = process.argv.slice(2);
const off = new Set(); const disabled = new Set();
for (let i = 0; i < args.length; i++) {
  if (args[i] === '-c') { const m = /^mcp_servers\\.([^.]+)\\.enabled=false$/.exec(args[i + 1] ?? ''); if (m) off.add(m[1]); i++; }
  else if (args[i] === '--disable') { disabled.add(args[++i]); }
}
if (process.env.FAKE_REJECT_DISABLE && disabled.size) { console.error('error: unexpected argument --disable'); process.exit(2); }
const plugin = new Set(JSON.parse(process.env.FAKE_PLUGIN ?? '[]'));
const servers = JSON.parse(process.env.FAKE_SERVERS).filter((s) => !(disabled.has('plugins') && plugin.has(s)));
// A plugin-defined server has no transport in configuration, so an override for it is rejected.
const unswitchable = new Set(JSON.parse(process.env.FAKE_UNSWITCHABLE ?? '[]'));
if (args.includes('mcp') && args.includes('list')) {
  for (const n of off) if (unswitchable.has(n) || plugin.has(n)) { console.error('Error: failed to load bootstrap configuration: invalid transport in mcp_servers.' + n); process.exit(1); }
  console.log(JSON.stringify(servers.map((s) => ({ name: s, enabled: !off.has(s) }))));
}
`;
let dir = '';
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); dir = ''; });
const check = (servers: string[], o: { unswitchable?: string[]; plugin?: string[]; rejectDisable?: boolean } = {}) => {
  dir = mkdtempSync(join(tmpdir(), 'aot-tools-'));
  writeFileSync(join(dir, 'fake.mjs'), FAKE);
  return checkCodexTools([process.execPath, join(dir, 'fake.mjs')], {
    ...process.env, FAKE_SERVERS: JSON.stringify(servers), FAKE_UNSWITCHABLE: JSON.stringify(o.unswitchable ?? []), FAKE_PLUGIN: JSON.stringify(o.plugin ?? []),
    ...(o.rejectDisable ? { FAKE_REJECT_DISABLE: '1' } : {}),
  });
};

describe('Codex MCP servers run outside the approval gate, so a governed run must not have one', () => {
  it('is fine when Codex has no MCP servers, and still turns plugins and nested agents off for the run', async () => {
    const r = await check([]);
    expect(r).toEqual({ overrides: CODEX_RUN_DISABLES, blocked: [], failed: null });
    expect(codexToolsRefusal(r)).toBeNull();
  });

  it('switches off, for the run only, every server Codex lets it switch off', async () => {
    const r = await check(['node_repl', 'notes']);
    expect(r.blocked).toEqual([]);
    expect(r.overrides).toEqual([...CODEX_RUN_DISABLES, '-c', 'mcp_servers.node_repl.enabled=false', '-c', 'mcp_servers.notes.enabled=false']);
    expect(codexToolsRefusal(r)).toBeNull();
  });

  it('a plugin-defined server (the computer-use one) is removed by the plugins switch, and the file-defined one by its override', async () => {
    const r = await check(['node_repl', 'cua_repl'], { plugin: ['cua_repl'] });
    expect(r.blocked).toEqual([]);
    expect(r.overrides).toEqual([...CODEX_RUN_DISABLES, '-c', 'mcp_servers.node_repl.enabled=false']);
    expect(codexToolsRefusal(r)).toBeNull();
  });

  it('still refuses with its name when a server cannot be switched off any way (Codex without the plugins switch)', async () => {
    const r = await check(['node_repl', 'cua_repl'], { plugin: ['cua_repl'], rejectDisable: true });
    expect(r.blocked).toEqual(['cua_repl']);
    expect(r.overrides).toEqual(['-c', 'mcp_servers.node_repl.enabled=false']);
    expect(codexToolsRefusal(r)).toMatch(/cua_repl.*outside AgentOnTrack's approval gate/);
  });

  it('reports a server that cannot be switched off, and refuses with its name', async () => {
    const r = await check(['node_repl', 'sealed'], { unswitchable: ['sealed'] });
    expect(r.blocked).toEqual(['sealed']);
    expect(codexToolsRefusal(r)).toMatch(/sealed.*outside AgentOnTrack's approval gate/);
  });

  it('never builds an override from a server name that is not a plain word', async () => {
    const r = await check(['ok_one', 'bad name; rm -rf /', 'x".y']);
    expect(r.overrides).toEqual([...CODEX_RUN_DISABLES, '-c', 'mcp_servers.ok_one.enabled=false']);
    expect(r.blocked).toEqual(['bad name; rm -rf /', 'x".y']);
  });

  it('refuses when Codex cannot be asked at all, instead of assuming there is nothing to worry about', async () => {
    dir = mkdtempSync(join(tmpdir(), 'aot-tools-'));
    const r = await checkCodexTools([join(dir, 'does-not-exist')], process.env);
    expect(r.failed).toMatch(/could not be read/);
    expect(codexToolsRefusal(r)).toMatch(/does not start Codex/);
  });
});
