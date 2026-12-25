/**
 * Whether AgentOnTrack's hook is in force in the person's own Hermes. Hermes keeps hooks in one config file for every project, and runs a hook only
 * after its owner accepted it. AgentOnTrack reads both and changes neither: a hook that was written down but not accepted is skipped by Hermes
 * with no more than a line in a log, so "configured" alone must never count as a gate.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** Where Hermes keeps its settings, by its own rule (hermes_constants.py, read 2026-12-25). */
export function hermesHome(env: NodeJS.ProcessEnv = process.env): string {
  if (env.HERMES_HOME?.trim()) return env.HERMES_HOME.trim();
  const home = env.HOME && process.platform !== 'win32' ? env.HOME : env.USERPROFILE ?? homedir();
  return process.platform === 'win32' ? join(env.LOCALAPPDATA?.trim() || join(home, 'AppData', 'Local'), 'hermes') : join(home, '.hermes');
}

const unquote = (s: string): string => {
  const t = s.trim();
  if (t.length > 1 && t.startsWith("'") && t.endsWith("'")) return t.slice(1, -1).replaceAll("''", "'");
  if (t.length > 1 && t.startsWith('"') && t.endsWith('"')) { try { return JSON.parse(t); } catch { return t.slice(1, -1); } }
  return t;
};
const indent = (l: string) => l.length - l.trimStart().length;

/**
 * The AgentOnTrack entry under hooks > pre_tool_call, read from the block form AgentOnTrack prints. Any other way of writing it is not recognised, which
 * reads as "not connected": the safe direction to be wrong in.
 */
export function readHermesHook(yaml: string): { command: string; failClosed: boolean; limited: boolean } | null {
  const lines = yaml.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#'));
  const top = lines.findIndex((l) => /^hooks:\s*$/.test(l));
  if (top < 0) return null;
  let i = top + 1;
  while (i < lines.length && indent(lines[i]!) > 0 && !/^\s+pre_tool_call:\s*$/.test(lines[i]!)) i++;
  if (i >= lines.length || !/^\s+pre_tool_call:\s*$/.test(lines[i]!)) return null;
  const depth = indent(lines[i]!);
  const entries: string[][] = [];
  for (i++; i < lines.length; i++) {
    const l = lines[i]!;
    if (indent(l) < depth || (indent(l) === depth && !l.trim().startsWith('- '))) break;
    if (l.trim().startsWith('- ')) entries.push([l.trim().slice(2)]); else entries.at(-1)?.push(l.trim());
  }
  for (const e of entries) {
    const field = (k: string) => { const l = e.find((x) => x.startsWith(`${k}:`)); return l === undefined ? undefined : unquote(l.slice(k.length + 1)); };
    const command = field('command');
    if (command && /\bhook hermes$/.test(command)) return { command, failClosed: field('fail_closed') === 'true', limited: field('matcher') !== undefined };
  }
  return null;
}

export interface HermesGate { ok: boolean; reason: 'ready' | 'not-configured' | 'not-fail-closed' | 'limited' | 'not-accepted'; command: string | null; configFile: string }
export function hermesGate(env: NodeJS.ProcessEnv = process.env): HermesGate {
  const home = hermesHome(env); const configFile = join(home, 'config.yaml');
  const no = (reason: HermesGate['reason'], command: string | null = null): HermesGate => ({ ok: false, reason, command, configFile });
  let hook: ReturnType<typeof readHermesHook>;
  try { hook = readHermesHook(readFileSync(configFile, 'utf8')); } catch { return no('not-configured'); }
  if (!hook) return no('not-configured');
  if (!hook.failClosed) return no('not-fail-closed', hook.command);
  if (hook.limited) return no('limited', hook.command);
  try {
    const a = JSON.parse(readFileSync(join(home, 'shell-hooks-allowlist.json'), 'utf8'));
    if (Array.isArray(a?.approvals) && a.approvals.some((x: any) => x?.event === 'pre_tool_call' && x?.command === hook!.command)) return { ok: true, reason: 'ready', command: hook.command, configFile };
  } catch { /* nothing accepted yet */ }
  return no('not-accepted', hook.command);
}

/** Runs the hook program Hermes would run, with a request it must refuse. */
export function hermesSelfTest(root: string, env: NodeJS.ProcessEnv = process.env): { ok: boolean; detail: string } {
  const g = hermesGate(env);
  if (!g.ok || !g.command) return { ok: false, detail: 'its AgentOnTrack hook is not in force. Connect it again to see what is missing' };
  const input = JSON.stringify({ hook_event_name: 'pre_tool_call', tool_name: 'terminal', tool_input: { command: 'agentontrack approve selftest' }, session_id: 'agentontrack-selftest', cwd: root });
  const r = spawnSync(g.command, { shell: true, input, encoding: 'utf8', timeout: 30_000, cwd: root, env: { ...env, AGENTONTRACK_ROOT: root, NoDefaultCurrentDirectoryInExePath: '1' } });
  return r.status === 0 && /"decision":"block"/.test(r.stdout ?? '') ? { ok: true, detail: 'The hook program ran and refused a test request' } : { ok: false, detail: `the hook program did not refuse a test request (exit ${r.status ?? 'none'})` };
}
