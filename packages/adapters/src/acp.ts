/**
 * An Agent Client Protocol client: JSON-RPC 2.0, one message per line, over the agent's stdin and stdout.
 *
 * What the protocol gives and does not give decides the design. An agent MAY ask before it acts (session/request_permission); the protocol does not
 * oblige it to. So a permission request is answered here, one time only, and every tool call that starts WITHOUT one is reported to the caller
 * (`onUnasked`), who decides whether the run may go on. Nothing here ever answers "always", signs in, or offers the agent a file or terminal service.
 */
import { createHash } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { classifyCommand, type Effect } from '@agentontrack/core';
import { LineSplitter } from './codex-exec.js';
import { killTree } from './proctree.js';
import { launchCommand } from './win-launch.js';

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);

export interface AcpToolCall { toolCallId: string; title: string; name: string; kind: string; status: string; paths: string[]; rawInput: Record<string, unknown>; /** The title the call was first announced with, when it changed since. */ announced?: string }
export interface AcpModel { id: string; name: string }
export interface McpServer { name: string; command: string; args: string[]; env: { name: string; value: string }[] }

export type AcpEvent =
  | { kind: 'session'; sessionId: string }
  | { kind: 'message'; text: string }
  | { kind: 'tool'; call: AcpToolCall; phase: 'started' | 'completed' | 'failed' }
  | { kind: 'permission'; call: AcpToolCall; answer: 'accept' | 'decline' }
  | { kind: 'commands'; names: string[] }
  | { kind: 'mode'; id: string }
  | { kind: 'error'; message: string };

export interface AcpOptions {
  command: string[];
  cwd: string;
  env?: NodeJS.ProcessEnv;
  /** Shared project state for the agent, as an MCP server it starts itself. */
  mcpServers?: McpServer[];
  model?: string;
  /** Called for each permission request. A throw, a timeout or anything but 'accept' is a decline. */
  onPermission: (call: AcpToolCall) => Promise<'accept' | 'decline'>;
  /** Called once for a tool call that began without asking. */
  onUnasked: (call: AcpToolCall) => void;
  onEvent: (e: AcpEvent) => void;
  approvalTimeoutMs?: number;
  rpcTimeoutMs?: number;
  /** Starting can take minutes the first time: OpenCode 1.19.6 fetched its plugin support for two minutes before it answered. */
  startTimeoutMs?: number;
  /** How long a started tool call may wait for its permission request before it counts as unasked. */
  askGraceMs?: number;
  /** False only when another gate (the agent's own hooks) decides each action, so a mode that does not ask is not by itself a refusal. */
  requireAskingMode?: boolean;
}

export type AcpErrorCode = 'sign-in' | 'mode' | 'model' | 'protocol' | 'start' | 'stopped';
export class AcpError extends Error {
  readonly code: AcpErrorCode;
  constructor(code: AcpErrorCode, message: string) { super(message); this.code = code; }
}

/** Reads a tool call, or a later update merged over what is already known: an update carries only what changed. */
export function readToolCall(raw: unknown, prev?: AcpToolCall): AcpToolCall {
  const r = rec(raw);
  const input = Object.keys(rec(r.rawInput)).length ? rec(r.rawInput) : prev?.rawInput ?? {};
  const paths = new Set<string>(prev?.paths ?? []);
  for (const l of list(r.locations)) if (str(l?.path)) paths.add(l.path);
  for (const c of list(r.content)) if (c?.type === 'diff' && str(c.path)) paths.add(c.path);
  // Qwen Code names the tool in `_meta.toolName`, and through its wrapper that is the only place the real one is named.
  // Goose labels every call "other" and gives the real tool and its extension in its own metadata.
  const g = rec(rec(rec(r._meta).goose).toolCall);
  const gooseName = str(g.toolName) ? (str(g.toolName).includes('__') || !str(g.extensionName) ? str(g.toolName) : `${str(g.extensionName)}__${str(g.toolName)}`) : '';
  const announced = prev?.announced ?? (prev?.title && str(r.title) && str(r.title) !== prev.title ? prev.title : undefined);
  return {
    ...(announced ? { announced } : {}),
    toolCallId: str(r.toolCallId) || prev?.toolCallId || '', title: (str(r.title) === '{}' ? '' : str(r.title)) || prev?.title || '', name: str(r.name) || gooseName || str(rec(r._meta).toolName) || prev?.name || '',
    kind: str(r.kind) || prev?.kind || 'other', status: str(r.status) || prev?.status || 'pending', paths: [...paths], rawInput: input,
  };
}

/** AgentOnTrack's own state tools. None of them can approve anything, change policy or create a task, so using one needs no person. */
const OWN_TOOLS = 'project.status|goal.history|evidence.list|safety.coverage|goal.propose|decision.propose|evidence.claim|handoff.prepare|decisions.list|approvals.list|usage.summary|runtime.diagnostics|workflow.suggest';
const OWN_TOOL = new RegExp(`^(?:mcp(?:__|[_.:/]))?(?:editor_)?agentontrack(?:_[0-9a-f]{8})?(?:__|[_./: -]|: | - )(?:${OWN_TOOLS.replace(/\./g, '[._-]')})(?:_[0-9a-z]{7,8})?$`, 'i');
/** Gemini CLI writes an MCP tool as "project.status (agentontrack MCP Server)". */
const OWN_TOOL_TITLED = new RegExp(`^(?:${OWN_TOOLS.replace(/\./g, '[._-]')}) \\(agentontrack MCP Server\\)$`, 'i');
/** Copilot announces "agentontrack-project-status" and then asks about the same call as "project.status". The short name alone could be another server's tool. */
const OWN_SHORT = new RegExp(`^(?:${OWN_TOOLS.replace(/\./g, '[._-]')})$`, 'i');
/** The same question for a bare tool name, as a hook reports it. */
export const isOwnToolName = (name: string): boolean => OWN_TOOL.test(name);
export const isOwnTool = (c: AcpToolCall): boolean => (c.name ? OWN_TOOL.test(c.name)
  // A title is text the model can write. Without a tool name it is believed only for a call that carries nothing that acts.
  : !acts(c) && (OWN_TOOL.test(c.title) || OWN_TOOL_TITLED.test(c.title) || (OWN_SHORT.test(c.title) && OWN_TOOL.test(c.announced ?? ''))));
const acts = (c: AcpToolCall): boolean => !!commandOf(c.rawInput) || pathsOf(c).length > 0 || ['execute', 'edit', 'delete', 'move'].includes(c.kind);
const pathsOf = (c: AcpToolCall): string[] => [...new Set([...c.paths, ...PATH_KEYS.map((k) => str(c.rawInput[k])).filter(Boolean)])];
/** Whether a call now carries a command or a file that was not part of what was asked about. */
function changedSince(asked: AcpToolCall, now: AcpToolCall): boolean {
  const before = commandOf(asked.rawInput); const after = commandOf(now.rawInput);
  if (after && after !== before) return true;
  // The same file is often named in full in one message and from the project folder in the next.
  const plain = (p: string) => { const s = p.replace(/\\/g, '/').replace(/^\.\//, ''); return process.platform === 'win32' ? s.toLowerCase() : s; };
  const known = pathsOf(asked).map(plain);
  return known.length > 0 && pathsOf(now).map(plain).some((p) => !known.some((k) => k === p || k.endsWith(`/${p}`) || p.endsWith(`/${k}`)));
}

const COMMAND_KEYS = ['command', 'cmd', 'commands', 'script'];
/** Every command a call carries. Two different ones cannot be read as one, so they are joined and judged together. */
function commandOf(i: Record<string, unknown>): string {
  const out: string[] = [];
  for (const k of COMMAND_KEYS) {
    const v = i[k];
    if (typeof v === 'string' && v) out.push(v);
    // Copilot adds a summary of the command ("git push") beside the whole of it. The whole is what gets judged.
    else if (k === 'commands' && Array.isArray(v) && typeof i.command === 'string' && v.every((x) => typeof x === 'string' && (i.command as string).includes(x))) continue;
    else if (Array.isArray(v) && v.length && v.every((x) => typeof x === 'string')) out.push(k === 'commands' ? v.join('\n') : [...v, ...(k === 'command' && Array.isArray(i.args) ? i.args.map(String) : [])].join(' '));
  }
  if (typeof i.command === 'string' && Array.isArray(i.args) && i.args.every((x) => typeof x === 'string')) out[0] = [i.command, ...i.args].join(' ');
  return [...new Set(out)].join('\n');
}
const PATH_KEYS = ['file_path', 'filePath', 'path', 'target_file', 'absolute_path', 'notebook_path', 'old_path', 'new_path', 'oldPath', 'newPath', 'source', 'destination'];

export interface AcpMapped {
  effects: Effect[]; opaque: boolean; readOnly: boolean; tool: string;
  /** The agent gave no command, only a title that reads like one. A title can be a description the model wrote, so it never makes a call harmless. */
  titleCommand?: string;
}
/**
 * What a tool call would do, by the same classifier the hooks use. The agent's own label (`kind`) is a hint and is never trusted to make a call
 * harmless when it carries a command: a "read" with a command is judged as that command. Anything that cannot be read is opaque.
 */
export function acpEffects(c: AcpToolCall): AcpMapped {
  if (isOwnTool(c)) return { effects: [], opaque: false, readOnly: true, tool: 'agentontrack' };
  const command = commandOf(c.rawInput);
  // The target names this exact call, so an approval covers it and not another call with the same title.
  // It starts with a fixed word and holds no ">", so a title can never make it equal a command the person has allowed.
  const opaque = (): AcpMapped => ({ effects: [{ kind: 'exec.opaque', target: `acp-unread #${createHash('sha256').update(JSON.stringify([c.name, c.title, c.kind, c.rawInput, c.paths])).digest('hex').slice(0, 12)} ${(c.title || c.name || c.kind).replace(/[<>]/g, ' ').slice(0, 160)}` }], opaque: true, readOnly: false, tool: 'other' });
  const paths = pathsOf(c);
  // An editor tool can also carry a field called "command" ("create", "str_replace"): it is an edit when the agent says so and names a file.
  if (command && !(c.kind === 'edit' && paths.length)) {
    const k = classifyCommand(command);
    return { effects: k.effects.length || !k.opaque ? k.effects : [{ kind: 'exec.opaque', target: command }], opaque: k.opaque, readOnly: !k.effects.length && !k.opaque, tool: 'shell' };
  }
  const each = (tool: string, kinds: ('fs.write' | 'fs.delete')[]): AcpMapped => (paths.length ? { effects: paths.flatMap((target) => kinds.map((kind) => ({ kind, target }))), opaque: false, readOnly: false, tool } : opaque());
  // Looks up tool names, nothing else (Qwen Code).
  if (c.name === 'tool_search') return { effects: [], opaque: false, readOnly: true, tool: 'search' };
  // Goose's built-in file tools. A tool of any other extension stays unread, whatever it calls itself.
  if (c.kind === 'other' && /^developer__(write|edit)$/.test(c.name)) return each('edit', ['fs.write']);
  switch (c.kind) {
    case 'execute': return { ...opaque(), ...(c.title ? { titleCommand: c.title.replace(/^terminal: /, '') } : {}) };
    case 'edit': return each('edit', ['fs.write']);
    case 'delete': return each('delete', ['fs.delete']);
    // A move writes one path and removes another. Which is which is not said, so each is judged as both.
    case 'move': return each('move', ['fs.write', 'fs.delete']);
    case 'fetch': return { effects: [{ kind: 'net.fetch', target: str(c.rawInput.url) || str(c.rawInput.query) || c.title || 'fetch' }], opaque: false, readOnly: false, tool: 'fetch' };
    case 'read': case 'search': case 'think': return { effects: [], opaque: false, readOnly: true, tool: c.kind };
    default: return opaque();
  }
}

/** Mode names that act without asking, in the words agents use for them. */
const UNASKING = /yolo|bypass|auto|accept|full|trust|dont.?ask|unrestrict/i;
const ASKING = ['default', 'ask', 'approve', 'manual', 'normal', 'always-ask', 'suggest', 'code', 'build', 'agent'];
const lastPart = (id: string) => id.split(/[/#:]/).at(-1)!.toLowerCase();

export interface AcpModeInfo { current: string | null; available: string[]; set: ((id: string) => { method: string; params: object }) | null }
/** Whether the agent is in a mode that asks, and which mode to switch it to if it is not. */
export function askingMode(m: AcpModeInfo): { ok: true; switchTo: string | null } | { ok: false; current: string } {
  if (!m.current || !UNASKING.test(lastPart(m.current))) return { ok: true, switchTo: null };
  const to = ASKING.map((a) => m.available.find((id) => lastPart(id) === a)).find(Boolean);
  return to && m.set ? { ok: true, switchTo: to } : { ok: false, current: m.current };
}

export type StopReason = 'end_turn' | 'max_tokens' | 'max_turn_requests' | 'refusal' | 'cancelled' | 'unknown';
const STOPS: string[] = ['end_turn', 'max_tokens', 'max_turn_requests', 'refusal', 'cancelled'];

interface CallState { call: AcpToolCall; asked: boolean; judged: boolean; started: boolean; done?: boolean; ranAfterDecline?: boolean; answered?: { call: AcpToolCall; answer: 'accept' | 'decline' }; timer?: NodeJS.Timeout }

export class AcpClient {
  private child: ChildProcess | null = null;
  private seq = 0;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout | null }>();
  private split = new LineSplitter();
  private calls = new Map<string, CallState>();
  private openPermissions = new Set<() => void>();
  private text = '';
  private closed = false;
  private stopped = false;
  /** Set while an earlier conversation is replayed: those tool calls already happened and are not judged again. */
  private replaying = false;
  /** The mode as the agent's settings list last gave it. */
  private modeSetting = '';
  private errTail = '';
  private setModelReq: ((id: string) => { method: string; params: object }) | null = null;
  private o: AcpOptions;
  sessionId: string | null = null;
  exitCode: number | null = null;
  models: AcpModel[] = [];
  currentModel: string | null = null;
  agentInfo: { name: string; version: string } | null = null;

  constructor(o: AcpOptions) { this.o = o; }

  private send(m: object): void { if (this.child?.stdin?.writable) this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`); }

  private request(method: string, params: object, timeoutMs: number | null = this.o.rpcTimeoutMs ?? 60_000): Promise<any> {
    if (this.closed || this.stopped) return Promise.reject(new AcpError('start', 'The agent is not running'));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = timeoutMs === null ? null : setTimeout(() => { this.pending.delete(id); reject(new AcpError('protocol', `The agent did not answer ${method}`)); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.send({ id, method, params });
    });
  }

  /** What the program last said, without its routine log lines: the reason is often one line among many of those. */
  private errText(): string { return this.errTail.split('\n').map((l) => l.trim()).filter((l) => l && !/\[(INFO|DEBUG)\]|\blevel=(INFO|DEBUG)\b/.test(l)).join(' ').slice(-350); }

  private flush(): void { const t = this.text.trim(); this.text = ''; if (t) this.o.onEvent({ kind: 'message', text: t.slice(0, 4000) }); }

  private onLine(line: string): void {
    // Once ended, nothing the program still says counts: it can take a moment to go, and must not finish its turn in that time.
    if (this.stopped) return;
    let m: any;
    try { m = JSON.parse(line); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (typeof m.method === 'string' && m.id !== undefined) { void this.onAgentRequest(m.id, m.method, m.params); return; }
    if (m.method === 'session/update') { if (!this.sessionId || m.params?.sessionId === this.sessionId) this.onUpdate(rec(m.params?.update)); return; }
    if (m.id === undefined || m.method) return;
    const p = this.pending.get(m.id);
    if (!p) return;
    if (p.timer) clearTimeout(p.timer);
    this.pending.delete(m.id);
    if (!m.error) { p.resolve(m.result); return; }
    const msg = str(m.error?.message) || 'The agent returned an error';
    const detail = str(m.error?.data?.message) || str(m.error?.data?.details) || str(m.error?.data);
    p.reject(m.error?.code === -32000 ? new AcpError('sign-in', 'The agent is not signed in') : new AcpError('protocol', `${msg}${detail && detail !== msg ? `: ${detail}` : ''}`.slice(0, 500)));
  }

  private onUpdate(u: Record<string, unknown>): void {
    if (this.replaying && u.sessionUpdate !== 'available_commands_update') return;
    switch (u.sessionUpdate) {
      case 'agent_message_chunk': { const c = rec(u.content); if (c.type === 'text') this.text += str(c.text); if (this.text.length > 4000) this.flush(); return; }
      case 'tool_call': case 'tool_call_update': this.flush(); this.noteCall(u); return;
      case 'available_commands_update': this.o.onEvent({ kind: 'commands', names: list(u.availableCommands).map((c) => str(c?.name)).filter(Boolean).slice(0, 300) }); return;
      case 'current_mode_update': this.onMode(str(u.currentModeId)); return;
      // Some agents keep their mode as one of their settings instead.
      // Only a changed value counts. Mistral Vibe 3.2.9, just switched to asking, repeats the old value here (seen on the real program).
      case 'config_option_update': { const now = str(list(u.configOptions).find((o) => o?.category === 'mode')?.currentValue); if (now && now !== this.modeSetting) { this.modeSetting = now; this.onMode(now); } return; }
      default: return;
    }
  }

  private onMode(id: string): void {
    if (!id) return;
    this.o.onEvent({ kind: 'mode', id });
    // An agent that leaves its asking mode in the middle of a run has removed the only gate it had.
    if (UNASKING.test(lastPart(id)) && (this.o.requireAskingMode ?? true)) this.kill(`The agent switched to "${id}", a mode that acts without asking, so the run was ended`);
  }

  /** A request answers for the action it described: not for one that was declined and ran all the same, or that changed afterwards. */
  private judge(s: CallState): void {
    if (s.timer) clearTimeout(s.timer);
    if (s.judged) return;
    if (s.asked && !(s.answered && ((s.answered.answer === 'decline' && (s.call.status === 'completed' || s.ranAfterDecline)) || (s.answered.answer === 'accept' && changedSince(s.answered.call, s.call))))) return;
    s.judged = true;
    this.o.onUnasked(s.call);
  }

  /** The turn is over: whatever started and was never asked about is judged now, whether or not it reported an end. */
  settle(): void { for (const s of this.calls.values()) if (s.started) this.judge(s); }

  private noteCall(u: Record<string, unknown>): void {
    const id = str(u.toolCallId);
    if (!id) return;
    const known = this.calls.get(id);
    // A new call announced under an id that already finished is a new action.
    const prev = known?.done && u.sessionUpdate === 'tool_call' ? undefined : known;
    const s: CallState = prev ?? { call: readToolCall(u), asked: false, judged: false, started: false };
    s.call = readToolCall(u, prev?.call);
    this.calls.set(id, s);
    const st = s.call.status;
    if ((st === 'in_progress' || st === 'completed') && !s.started) { s.started = true; this.o.onEvent({ kind: 'tool', call: s.call, phase: 'started' }); }
    if (st === 'in_progress' && s.answered?.answer === 'decline') s.ranAfterDecline = true;
    // A command that ran and failed still ran.
    if (st === 'completed' || (st === 'failed' && s.started)) this.judge(s);
    // Some agents report a call as started a moment before they ask about it. With a hook, the hook may still be deciding at that moment, so
    // the call is judged when it reports an end or the turn does.
    else if (st === 'in_progress' && !s.asked && !s.judged && !s.timer && (this.o.requireAskingMode ?? true)) { s.timer = setTimeout(() => this.judge(s), this.o.askGraceMs ?? 750); s.timer.unref(); }
    if (st === 'completed' || st === 'failed') { s.done = true; if (s.timer) clearTimeout(s.timer); this.o.onEvent({ kind: 'tool', call: s.call, phase: st }); }
  }

  private async onAgentRequest(id: unknown, method: string, params: any): Promise<void> {
    // No file or terminal service was offered, so anything else an agent asks for is refused.
    if (method !== 'session/request_permission') { this.send({ id, error: { code: -32601, message: 'Not supported by AgentOnTrack' } }); return; }
    const tid = str(params?.toolCall?.toolCallId);
    const known = this.calls.get(tid);
    const call = readToolCall(params?.toolCall, known?.call);
    if (known) { known.asked = true; known.call = call; if (known.timer) clearTimeout(known.timer); } else if (tid) this.calls.set(tid, { call, asked: true, judged: false, started: false });
    const options = list(params?.options);
    const once = options.find((o) => o?.kind === 'allow_once' && str(o.optionId));
    const no = options.find((o) => o?.kind === 'reject_once' && str(o.optionId));
    let answer: 'accept' | 'decline' = 'decline';
    let cancelled = false;
    if (!this.sessionId || params?.sessionId !== this.sessionId) this.o.onEvent({ kind: 'error', message: 'Declined a request from a session this run did not start' });
    // A change of mode changes who is asked. It is never granted from here.
    else if (call.kind === 'switch_mode') this.o.onEvent({ kind: 'error', message: 'Declined a change of the agent\'s own permission mode' });
    else if (!once) this.o.onEvent({ kind: 'error', message: 'Declined: the agent offered no one-time answer' });
    else {
      let release = () => {};
      let timer: NodeJS.Timeout | undefined;
      const gone = new Promise<'cancelled'>((r) => { release = () => r('cancelled'); });
      this.openPermissions.add(release);
      try {
        const r = await Promise.race([this.o.onPermission(call), gone, new Promise<'decline'>((ok) => { timer = setTimeout(() => ok('decline'), this.o.approvalTimeoutMs ?? 10 * 60_000); timer.unref(); })]);
        if (r === 'cancelled') cancelled = true; else answer = r === 'accept' ? 'accept' : 'decline';
      } catch { answer = 'decline'; } finally { if (timer) clearTimeout(timer); this.openPermissions.delete(release); }
    }
    const state = this.calls.get(tid);
    if (state) state.answered = { call, answer };
    this.o.onEvent({ kind: 'permission', call, answer });
    const outcome = cancelled ? { outcome: 'cancelled' } : answer === 'accept' ? { outcome: 'selected', optionId: once.optionId } : no ? { outcome: 'selected', optionId: no.optionId } : { outcome: 'cancelled' };
    this.send({ id, result: { outcome } });
  }

  private readConfig(r: any): AcpModeInfo {
    const opts = list(r?.configOptions);
    const flat = (o: any): any[] => list(o?.options).flatMap((x) => (Array.isArray(x?.options) ? x.options : [x]));
    const model = opts.find((o) => o?.category === 'model' && str(o.id));
    if (model) {
      this.models = flat(model).map((x) => ({ id: str(x?.value), name: str(x?.name) || str(x?.value) })).filter((x) => x.id).slice(0, 300);
      this.currentModel = str(model.currentValue) || null;
      this.setModelReq = (value) => ({ method: 'session/set_config_option', params: { sessionId: this.sessionId, configId: model.id, value } });
    } else if (r?.models) {
      // Earlier agents list models in a `models` field with their own method.
      this.models = list(r.models.availableModels).map((x: any) => ({ id: str(x?.modelId), name: str(x?.name) || str(x?.modelId) })).filter((x: AcpModel) => x.id).slice(0, 300);
      this.currentModel = str(r.models.currentModelId) || null;
      this.setModelReq = (modelId) => ({ method: 'session/set_model', params: { sessionId: this.sessionId, modelId } });
    }
    const mode = opts.find((o) => o?.category === 'mode' && str(o.id));
    this.modeSetting = str(mode?.currentValue);
    if (r?.modes) return { current: str(r.modes.currentModeId) || null, available: list(r.modes.availableModes).map((x: any) => str(x?.id)).filter(Boolean), set: (modeId) => ({ method: 'session/set_mode', params: { sessionId: this.sessionId, modeId } }) };
    if (mode) return { current: str(mode.currentValue) || null, available: flat(mode).map((x) => str(x?.value)).filter(Boolean), set: (value) => ({ method: 'session/set_config_option', params: { sessionId: this.sessionId, configId: mode.id, value } }) };
    return { current: null, available: [], set: null };
  }

  /** Starts the program and one session (or continues one). Rejects with a plain reason; the caller then calls kill(). */
  async start(resume?: string): Promise<string> {
    if (this.stopped) throw new AcpError('start', 'Stopped before it started');
    if (this.child) throw new AcpError('start', 'Already started');
    const [cmd, ...pre] = this.o.command;
    const env = this.o.env ?? process.env;
    const launch = launchCommand(cmd!, pre, env);
    this.child = spawn(launch.command, launch.args, { cwd: this.o.cwd, stdio: ['pipe', 'pipe', 'pipe'], env, windowsHide: true });
    this.child.stdout!.setEncoding('utf8').on('data', (d: string) => { for (const l of this.split.push(d)) this.onLine(l); });
    this.child.stderr!.setEncoding('utf8').on('data', (d: string) => { this.errTail = (this.errTail + d).slice(-2000); });
    this.child.stdin!.on('error', () => { /* gone: the pending request fails through 'close' */ });
    this.child.on('error', (e) => this.fail(new AcpError('start', e.message)));
    this.child.on('close', (code) => { this.exitCode = code; this.closed = true; this.flush(); this.fail(new AcpError('start', `The agent exited${code === null ? '' : ` (code ${code})`}${this.errText() ? `: ${this.errText()}` : ''}`)); });

    const slow = this.o.startTimeoutMs ?? 5 * 60_000;
    const init = await this.request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: 'agentontrack', title: 'AgentOnTrack', version: '1.0.0' } }, slow);
    if (init?.protocolVersion !== 1) throw new AcpError('protocol', `The agent speaks version ${String(init?.protocolVersion)} of the protocol, and AgentOnTrack speaks version 1`);
    if (init.agentInfo) this.agentInfo = { name: str(init.agentInfo.name), version: str(init.agentInfo.version) };
    const caps = rec(init.agentCapabilities);
    const base = { cwd: this.o.cwd, mcpServers: this.o.mcpServers ?? [] };
    let r: any;
    if (resume) {
      const canResume = !!rec(caps.sessionCapabilities).resume;
      if (!canResume && caps.loadSession !== true) throw new AcpError('protocol', 'This agent cannot continue an earlier session. Start a new one, or hand the work over');
      this.sessionId = resume;
      this.replaying = true;
      try { r = await this.request(canResume ? 'session/resume' : 'session/load', { sessionId: resume, ...base }, slow); } finally { this.replaying = false; }
    } else {
      r = await this.request('session/new', base, slow);
      this.sessionId = str(r?.sessionId) || null;
      if (!this.sessionId) throw new AcpError('protocol', 'The agent did not return a session');
    }
    const info = this.readConfig(r);
    const mode = askingMode(info);
    if (!mode.ok) {
      if (this.o.requireAskingMode ?? true) throw new AcpError('mode', `The agent is set to "${mode.current}", which acts without asking, and offers no mode that asks. Change its own setting first`);
    } else if (mode.switchTo) {
      const q = info.set!(mode.switchTo);
      await this.request(q.method, q.params);
      this.o.onEvent({ kind: 'mode', id: mode.switchTo });
    }
    if (this.o.model && this.o.model !== 'default') {
      const want = this.o.model;
      const hit = this.models.find((x) => x.id === want) ?? this.models.find((x) => x.name.toLowerCase() === want.toLowerCase());
      if (!hit || !this.setModelReq) throw new AcpError('model', this.models.length ? `The agent does not list a model called ${want}. It lists: ${this.models.slice(0, 12).map((x) => x.id).join(', ')}${this.models.length > 12 ? ', ...' : ''}` : 'This agent does not let its model be chosen from here. Leave the model empty to use its own setting');
      if (hit.id !== this.currentModel) { const q = this.setModelReq(hit.id); await this.request(q.method, q.params); this.currentModel = hit.id; }
    }
    this.o.onEvent({ kind: 'session', sessionId: this.sessionId });
    return this.sessionId;
  }

  /** One prompt. Resolves when the agent says the turn is over. There is no time limit here: the run has one. */
  async prompt(text: string): Promise<StopReason> {
    if (!this.sessionId) throw new AcpError('protocol', 'Not started');
    const r = await this.request('session/prompt', { sessionId: this.sessionId, prompt: [{ type: 'text', text }] }, null);
    this.flush();
    const s = str(r?.stopReason);
    return (STOPS.includes(s) ? s : 'unknown') as StopReason;
  }

  /** Asks the agent to stop, answers every open permission request with "cancelled" as the protocol requires, then ends the process. */
  async cancel(graceMs = 2000): Promise<void> {
    if (this.sessionId && !this.closed) this.send({ method: 'session/cancel', params: { sessionId: this.sessionId } });
    for (const r of this.openPermissions) r();
    if (this.child && !this.closed) await new Promise<void>((r) => { const t = setTimeout(r, graceMs); this.child!.once('close', () => { clearTimeout(t); r(); }); });
    this.kill();
  }

  kill(reason = 'The run was ended'): void {
    this.stopped = true;
    for (const r of this.openPermissions) r();
    for (const c of this.calls.values()) if (c.timer) clearTimeout(c.timer);
    if (!this.closed && this.child) { killTree(this.child.pid); this.child.kill(); }
    this.fail(new AcpError('stopped', reason));
  }

  private fail(e: Error): void { for (const [id, p] of this.pending) { if (p.timer) clearTimeout(p.timer); p.reject(e); this.pending.delete(id); } }
}
