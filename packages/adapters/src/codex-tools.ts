import { execFile } from 'node:child_process';
import { launchCommand } from './win-launch.js';

/*
 * Codex asks AgentOnTrack before it runs a shell command or applies a patch, so those are decided before they happen. An MCP server that Codex has loaded
 * (for example a JavaScript runner added by a desktop app's plugin) is different: its tool calls run in its own process, outside Codex's sandbox, with no
 * approval request, so AgentOnTrack cannot decide them first. Observed on 2026-11-20: Codex edited a file through `node_repl` without any request.
 *
 * So a governed Codex run must not have one. This asks Codex itself (`codex mcp list --json`, a public command) which servers are enabled, switches each off
 * with Codex's documented `-c mcp_servers.NAME.enabled=false` override for this run only (nothing in the person's configuration is edited), and checks that
 * Codex accepted every override. Any server that cannot be switched off is reported in `blocked`, and the caller must then refuse to start Codex.
 */

export interface CodexToolsCheck {
  /** `-c key=value` pairs to put before the subcommand: they switch off, for this run only, every server that could be switched off. */
  overrides: string[];
  /** Enabled servers that could NOT be switched off. Codex must not be started while there are any. */
  blocked: string[];
  /** Why the check itself could not be completed (then Codex must not be started either). */
  failed: string | null;
}

const NAME = /^[A-Za-z0-9_-]{1,64}$/;
type Server = { name: string; enabled: boolean };

function listServers(command: string[], extra: string[], env: NodeJS.ProcessEnv): Promise<{ ok: true; servers: Server[] } | { ok: false; why: string }> {
  return new Promise((resolve) => {
    let launch: { command: string; args: string[] };
    try { launch = launchCommand(command[0]!, [...command.slice(1), ...extra, 'mcp', 'list', '--json'], env); } catch (e) { resolve({ ok: false, why: e instanceof Error ? e.message : 'could not start Codex' }); return; }
    execFile(launch.command, launch.args, { encoding: 'utf8', timeout: 20_000, windowsHide: true, env, maxBuffer: 1 << 20 }, (err, stdout, stderr) => {
      if (err) { resolve({ ok: false, why: `${String(stderr || err.message)}`.replace(/\s+/g, ' ').trim().slice(0, 200) }); return; }
      try {
        const j = JSON.parse(String(stdout));
        const list = Array.isArray(j) ? j : [];
        resolve({ ok: true, servers: list.filter((x: any) => x && typeof x.name === 'string').map((x: any) => ({ name: x.name as string, enabled: x.enabled !== false })) });
      } catch { resolve({ ok: false, why: 'its tool list was not readable' }); }
    });
  });
}

/**
 * Codex's own per-run feature switches (`--disable NAME`, the documented form of `-c features.NAME=false`; nothing on disk changes). `plugins` removes every server a plugin
 * supplies (the computer-use / browser plugin's `cua_repl` is one: a `-c mcp_servers.cua_repl.enabled=false` override is rejected for it, because the plugin, not the
 * configuration file, defines it). `multi_agent` removes nested agents. Verified against codex-cli 0.171.0 on 2026-11-21. Used only if Codex accepts them.
 */
export const CODEX_RUN_DISABLES = ['--disable', 'plugins', '--disable', 'multi_agent'];

export async function checkCodexTools(command: string[] = ['codex'], env: NodeJS.ProcessEnv = process.env): Promise<CodexToolsCheck> {
  // Prefer the feature switches; if this Codex does not take them, fall back to asking without them (anything then left enabled must still be switched off one by one).
  let base: string[] = CODEX_RUN_DISABLES;
  let first = await listServers(command, base, env);
  if (!first.ok) { base = []; first = await listServers(command, base, env); }
  if (!first.ok) return { overrides: [], blocked: [], failed: `Codex's tool list could not be read (${first.why})` };
  const enabled = first.servers.filter((s) => s.enabled).map((s) => s.name);
  const overrides: string[] = [...base];
  const blocked: string[] = [];
  for (const name of enabled) {
    if (!NAME.test(name)) { blocked.push(name); continue; }
    const one = ['-c', `mcp_servers.${name}.enabled=false`];
    const r = await listServers(command, [...base, ...one], env);
    // Accepted only if Codex took the override AND now reports that server as off.
    if (r.ok && r.servers.find((s) => s.name === name)?.enabled === false) overrides.push(...one); else blocked.push(name);
  }
  return { overrides, blocked, failed: null };
}

/** The plain sentence for a person who cannot start Codex because of this. */
export function codexToolsRefusal(c: CodexToolsCheck): string | null {
  if (c.failed) return `Codex was not started: ${c.failed}. AgentOnTrack does not start Codex when it cannot tell which tools Codex can use without asking.`;
  if (c.blocked.length) return `Codex was not started: it has ${c.blocked.length === 1 ? 'a tool' : 'tools'} (${c.blocked.join(', ')}) that ${c.blocked.length === 1 ? 'runs' : 'run'} outside AgentOnTrack's approval gate and cannot be switched off from here. Turn ${c.blocked.length === 1 ? 'it' : 'them'} off in Codex's own settings (or remove the plugin that adds ${c.blocked.length === 1 ? 'it' : 'them'}), then press Check again.`;
  return null;
}
