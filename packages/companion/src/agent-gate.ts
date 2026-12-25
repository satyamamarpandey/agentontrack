import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { ACP_AGENTS, agentName, type OwnAgent, setOwnAgents, hermesGate, hermesHookConfig, hermesSelfTest, type McpServer, PROVIDERS, providerInstalled, providerSelfTest, providerTrusted, resolveOnWindows } from '@agentontrack/adapters';
import { agentontrackHome } from '@agentontrack/core';
import type { AcpGate } from './acp-run.js';

/**
 * What stands between an agent and an action, per project. An agent with a hook adapter is gated by its hook. One without can only be gated by its own
 * requests, which is weaker, so it is connected by a person who was told that, and the choice is kept here: per project, in the owner's home folder.
 */
const file = () => join(agentontrackHome(), 'agent-connections.json');
type Connections = Record<string, Record<string, { at: string }>>;
const load = (): Connections => { try { const o = JSON.parse(readFileSync(file(), 'utf8')); return o && typeof o === 'object' ? o : {}; } catch { return {}; } };
const rootKey = (root: string) => { let r = root; try { r = realpathSync.native(root); } catch { /* as given */ } return process.platform === 'win32' ? r.toLowerCase() : r; };

export const askConnected = (id: string, root: string): boolean => Object.hasOwn(load()[rootKey(root)] ?? {}, id);
export function setAskConnected(id: string, root: string, on: boolean): void {
  const all = load(); const k = rootKey(root); const mine = { ...all[k] };
  if (on) mine[id] = { at: new Date().toISOString() }; else delete mine[id];
  if (Object.keys(mine).length) all[k] = mine; else delete all[k];
  mkdirSync(dirname(file()), { recursive: true });
  writeFileSync(file(), `${JSON.stringify(all, null, 2)}\n`, { mode: 0o600 });
}

const ownFile = () => join(agentontrackHome(), 'own-agents.json');
export function loadOwnAgents(): OwnAgent[] {
  let list: OwnAgent[] = [];
  try { const o = JSON.parse(readFileSync(ownFile(), 'utf8')); if (Array.isArray(o)) list = o.filter((a) => typeof a?.id === 'string' && typeof a.name === 'string' && Array.isArray(a.command) && a.command.every((x: unknown) => typeof x === 'string') && (isAbsolute(a.command[0] ?? '') || !/[\\/]/.test(a.command[0] ?? ''))); } catch { /* none added */ }
  setOwnAgents(list);
  return list;
}
const saveOwn = (list: OwnAgent[]) => { mkdirSync(dirname(ownFile()), { recursive: true }); writeFileSync(ownFile(), `${JSON.stringify(list, null, 2)}\n`, { mode: 0o600 }); setOwnAgents(list); };
/** Adds a program of the person's own. It is started without a shell, so the command is split here and nothing in it is expanded. */
export function addOwnAgent(name: string, commandLine: string): OwnAgent {
  const command = splitCommand(commandLine);
  if (!command.length) throw new Error('Say which program to start');
  // A relative address would be looked for in one folder and started from another, the project, where an agent can write.
  if (/[\\/]/.test(command[0]!) && !isAbsolute(command[0]!)) throw new Error('Give a program on your PATH, or its full address, not a relative one');
  if (!onPath(command[0]!)) throw new Error(`${command[0]} was not found on this computer. Give a program on your PATH, or its full address in quotes`);
  const list = loadOwnAgents();
  const base = `own-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 18).replace(/-$/, '') || 'agent'}`;
  let id = base; for (let n = 2; list.some((a) => a.id === id); n++) id = `${base}-${n}`;
  const a = { id, name, command };
  saveOwn([...list, a]);
  return a;
}
export function removeOwnAgent(id: string): void {
  // Its connections go from every project: a later agent can take the same name, and must not inherit them.
  const all = load();
  for (const k of Object.keys(all)) { delete all[k]![id]; if (!Object.keys(all[k]!).length) delete all[k]; }
  if (existsSync(file())) writeFileSync(file(), JSON.stringify(all, null, 2) + '\n', { mode: 0o600 });
  saveOwn(loadOwnAgents().filter((a) => a.id !== id));
}

/**
 * Agents whose own hook was seen deciding actions while they were started over the protocol (benchmarks/results/acp-certification.json). Having a hook is not
 * enough: Gemini CLI 0.74.1 runs its hooks in a terminal and skips them when another program starts it. An agent is added here after a run on the real
 * program shows its hook reporting, and until then only its own requests count as its gate.
 */
const HOOK_SEEN = new Set(['opencode', 'copilot', 'hermes']);
export const gateKind = (id: string): AcpGate => (HOOK_SEEN.has(id) ? 'hooks' : 'asks');

/** The gate this agent has right now in this project, or null when it is not connected. A worktree does not hold the project's hook files. */
export function gateNow(id: string, root: string, worktree = false): AcpGate | null {
  // Hermes keeps its hooks with the person, not the project, so they also hold in a worktree. It asks only about commands it finds dangerous, so its own
  // requests are never accepted as the gate.
  if (id === 'hermes') return hermesGate().ok ? 'hooks' : null;
  if (!worktree && gateKind(id) === 'hooks') return providerInstalled(PROVIDERS[id]!, root) && providerTrusted(PROVIDERS[id]!, root) ? 'hooks' : null;
  return askConnected(id, root) ? 'asks' : null;
}

/** Refuses a start when the hook that is supposed to decide does not refuse a test request. */
export function gateSelfTest(id: string, root: string, gate: AcpGate): { ok: boolean; detail: string } {
  if (id === 'hermes') return hermesSelfTest(root);
  return gate === 'hooks' ? providerSelfTest(PROVIDERS[id]!, root) : { ok: true, detail: 'No hook: the agent\'s own requests are the gate' };
}

export interface ManualStep { file: string | null; text: string | null; say: string }
/** What is still to be done by hand for Hermes, or null when its hook is in force. AgentOnTrack does not edit a config that covers every project. */
export function hermesStep(selfCommand: string): ManualStep | null {
  const g = hermesGate();
  if (g.ok) return null;
  if (g.reason === 'not-accepted') return { file: null, text: 'hermes acp --accept-hooks --check', say: 'The hook is in your Hermes config, but Hermes skips a hook until you accept it. Run this in a terminal, then connect again. It accepts every hook in that config file, so look at the file first if you did not write all of it.' };
  const say = g.reason === 'not-fail-closed' ? 'The hook is in your Hermes config without "fail_closed: true". Without it, Hermes runs the action when the hook cannot answer. Replace it with this, then connect again.'
    : g.reason === 'limited' ? 'The hook in your Hermes config has a "matcher", so it does not see every action. Replace it with this, then connect again.'
      : 'Add this to your Hermes config. It applies to every project you use Hermes in, so AgentOnTrack does not change the file for you. If the file already has a "hooks:" part, merge the two. Then connect again.';
  return { file: g.configFile, text: hermesHookConfig(selfCommand), say };
}

/** For running a program by its bare name: on Windows a shell would otherwise take a file of that name in the current folder first. */
export const probeEnv = (): NodeJS.ProcessEnv => ({ ...process.env, NoDefaultCurrentDirectoryInExePath: '1' });

export function connectHooks(id: string, root: string, selfCommand: string): string[] {
  const a = PROVIDERS[id]!;
  // OpenCode's two versions load different plugins, and the wrong one is silently ignored.
  const v = id === 'opencode' ? /(\d+)\.\d+/.exec(spawnSync(a.bin, a.versionArgs, { encoding: 'utf8', timeout: 15_000, shell: process.platform === 'win32', env: probeEnv() }).stdout ?? '') : null;
  return a.install(root, `${selfCommand} --root "${root.replace(/\\/g, '/')}"`, { v2: !!v && Number(v[1]) >= 2 });
}

/** Where a program is, without running it: most agents are not on a given computer, and starting each to find out is slow. */
const pathCache = new Map<string, { at: number; v: boolean }>();
export function onPath(bin: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const k = `${bin}\0${env.PATH ?? env.Path ?? ''}`; const hit = pathCache.get(k);
  if (hit && Date.now() - hit.at < 30_000) return hit.v;
  if (pathCache.size > 200) pathCache.clear();
  const v = lookUp(bin, env); pathCache.set(k, { at: Date.now(), v });
  return v;
}
function lookUp(bin: string, env: NodeJS.ProcessEnv): boolean {
  if (isAbsolute(bin)) return existsSync(bin);
  if (process.platform === 'win32') return resolveOnWindows(bin, env) !== null;
  return (env.PATH ?? '').split(delimiter).filter(Boolean).some((d) => { try { accessSync(join(d, bin), constants.X_OK); return true; } catch { return false; } });
}
export const programOf = (id: string): string | null => ACP_AGENTS[id]?.bins.find((b) => onPath(b)) ?? null;

/** Splits the command AgentOnTrack is started with ("C:/x/node" "C:/y/index.js") into a program and its arguments. */
export function splitCommand(c: string): string[] { return [...c.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]!); }

/** The project's shared state, offered to the agent as an MCP server: the same goal, decisions, evidence and handoffs every other agent sees. */
export function stateServer(id: string, root: string, selfCommand: string): McpServer[] {
  const [command, ...args] = splitCommand(selfCommand);
  if (!command || !existsSync(command)) return [];
  const home = process.env.AGENTONTRACK_HOME;
  return [{ name: 'agentontrack', command, args: [...args, 'mcp', id], env: [{ name: 'AGENTONTRACK_ROOT', value: root }, ...(home ? [{ name: 'AGENTONTRACK_HOME', value: home }] : [])] }];
}

/** A condition of the maker's that decides whether a person may use the agent this way, read on 2026-12-25 (docs/provider-terms.md). */
const MAKER_TERMS: Record<string, string> = {
  gemini: 'Google stopped accepting free, Pro and Ultra sign-ins in Gemini CLI: it needs an API key or a Code Assist licence.',
  cursor: 'Cursor\'s acceptable use policy bars automated access; read it for your plan.',
  devin: 'Cognition licenses Devin for internal business purposes only.',
  qwen: 'The Qwen subscription is for private, non-commercial use, and plan keys are for interactive use only.',
  kimi: 'The Kimi Code subscription is for personal, interactive use only.',
  vibe: 'Mistral\'s terms restrict combining Vibe with products offered to others, and runs started here may be billed as API use.',
  cline: 'If Cline uses your Claude or Gemini subscription, that company\'s rules apply and may not allow it.',
  goose: 'If Goose uses your Claude or Gemini subscription, that company\'s rules apply and may not allow it.',
};
export const askOnlyNotice = (id: string): string => `${Object.hasOwn(PROVIDERS, id) ? `${agentName(id)}'s hook has not been seen working when AgentOnTrack starts it` : `${agentName(id)} has no AgentOnTrack hook`}, so nothing checks an action before it happens except ${agentName(id)}'s own request for permission. If it acts without asking, AgentOnTrack finds out when the action is reported, and ends the run if the policy did not allow it. The action may already have happened.${MAKER_TERMS[id] ? ` ${MAKER_TERMS[id]}` : ''}`;
