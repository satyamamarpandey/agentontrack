import { AcpClient, type AcpError, acpEffects, type AcpMapped, type AcpModel, type AcpToolCall, agentName, isOwnTool, type McpServer, type StopReason } from '@agentontrack/adapters';
import { approvalView, classifyCommand, normalizeEffects, type Effect, type Project } from '@agentontrack/core';

/**
 * How one run of an ACP agent is decided.
 *
 * `hooks`: the agent's own pre-action hook is installed and refused a test request, so it decides each action before it happens. The agent's permission
 *   request is then a second question about the same action, and it is not put to a person twice.
 * `asks`: no hook exists for this agent (or none reaches the folder it works in), so the only thing that comes before an action is the agent's own request.
 *   The protocol lets an agent act without one. Such an action is judged when it is reported, which can be after it ran, and a run that did
 *   something the policy would not have allowed is ended. That is detection, not prevention, and the record says which it was.
 */
export type AcpGate = 'hooks' | 'asks';

export interface AcpRunDeps {
  agent: string;
  gate: AcpGate;
  p: Project;
  /** Where the agent works: the project folder or a worktree. */
  cwd: string;
  command: string[];
  env: NodeJS.ProcessEnv;
  model: string;
  readOnly: boolean;
  mcpServers: McpServer[];
  resume?: string;
  say: (line: string) => void;
  isRunning: () => boolean;
  onSession: (id: string) => void;
  onCommands: (names: string[]) => void;
  onModels: (models: AcpModel[], current: string | null) => void;
  approvalWaitMs?: number;
  approvalPollMs?: number;
  askGraceMs?: number;
}

export interface AcpRunResult { outcome: 'finished' | 'failed' | 'stopped'; sessionId: string | null; exitCode: number | null; reason?: string; unaskedStops: number; model: string | null; agentVersion: string | null }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const key = (e: Effect[]) => JSON.stringify(e.map((x) => `${x.kind} ${x.target}`).sort());

export class AcpRun {
  private client: AcpClient;
  private sessionId: string | null = null;
  private hookSeqStart: number;
  private usedHookSeqs = new Set<number>();
  /** Accepted here on an approval that the agent's hook is expected to spend when the action runs. */
  private unspent = new Map<string, () => void>();
  /** Calls accepted here, whose hook record is spent when they are done so that it cannot answer for another action. */
  private accepted = new Map<string, AcpMapped>();
  private unaskedStops = 0;
  private stopReason: string | null = null;

  constructor(private readonly d: AcpRunDeps) {
    this.hookSeqStart = d.p.store.head()?.seq ?? 0;
    this.client = new AcpClient({
      command: d.command, cwd: d.cwd, env: d.env, model: d.model, mcpServers: d.mcpServers, requireAskingMode: d.gate === 'asks',
      ...(d.askGraceMs !== undefined ? { askGraceMs: d.askGraceMs } : {}), approvalTimeoutMs: (d.approvalWaitMs ?? 10 * 60_000) + 5000,
      onPermission: async (c) => { const answer = await this.adjudicate(c); if (answer === 'accept' && d.gate === 'hooks') this.accepted.set(c.toolCallId, this.map(c)); return answer; },
      onUnasked: (c) => this.judgeUnasked(c),
      onEvent: (e) => {
        if (e.kind === 'session') { this.sessionId = e.sessionId; d.onSession(e.sessionId); }
        else if (e.kind === 'message') d.say(e.text.slice(0, 4000));
        else if (e.kind === 'commands') d.onCommands(e.names);
        else if (e.kind === 'mode') d.say(`[mode] ${e.id}`);
        else if (e.kind === 'error') d.say(`error: ${e.message}`);
        else if (e.kind === 'tool') this.onTool(e.call, e.phase);
      },
    });
  }

  /** Gemini CLI sends no input with a command, and its title is the command itself, whole (its source, 0.74.1). For any other agent a title is only a title. */
  private map(c: AcpToolCall): AcpMapped {
    const m = acpEffects(c);
    return this.d.agent === 'gemini' && m.titleCommand ? acpEffects({ ...c, rawInput: { command: c.title } }) : m;
  }

  private what(c: AcpToolCall, m: AcpMapped): string { return (m.effects.map((e) => e.target).join(', ') || c.title || c.name || c.kind).replace(/\s+/g, ' ').slice(0, 200); }

  private request(c: AcpToolCall, m: AcpMapped, coverage: 'enforced' | 'observed-only') {
    return {
      runtime: this.d.agent, ...(this.sessionId ? { sessionId: this.sessionId } : {}), cwd: this.d.cwd, tool: `acp:${m.tool}`, effects: m.effects, opaque: m.opaque, coverage,
      rawInput: { name: c.name, title: c.title, kind: c.kind, input: c.rawInput, paths: c.paths }, skipObservation: m.readOnly,
      // Before the action, what cannot be read is held for a person. After it, holding is no longer possible, so the project's own rule applies.
      strictOpaque: coverage === 'enforced',
    };
  }

  /** The hook's own record of this action, if the agent's hook reported one in this run. Each record answers for one action only. */
  private hookRecord(m: AcpMapped, exact: boolean, spend = true, refused = false): boolean {
    // A file is named the same by both sides, so another file's record never stands in. Only a command can be worded differently.
    const strict = exact || m.effects.some((e) => e.kind.startsWith('fs.'));
    const roots = this.d.p.worktrees().filter((w) => w.status === 'active').map((w) => w.path);
    const mine = key(normalizeEffects(this.d.p.root, { effects: m.effects, cwd: this.d.cwd, roots }));
    const kinds = JSON.stringify(m.effects.map((e) => e.kind).sort());
    for (const e of this.d.p.store.byType(['action.requested'])) {
      if (e.seq <= this.hookSeqStart || this.usedHookSeqs.has(e.seq) || e.actor.runtime !== this.d.agent || String(e.payload.tool).startsWith('acp:') || (e.payload.decision !== 'allow') !== refused) continue;
      const theirs = (e.payload.effects ?? []) as Effect[];
      if (key(theirs) === mine || (!strict && JSON.stringify(theirs.map((x) => x.kind).sort()) === kinds)) { if (spend) this.usedHookSeqs.add(e.seq); return true; }
    }
    return false;
  }

  /** Why this call leaves an isolated project. A command the agent does not show is left to its hook, which reads it; with no hook it is refused. */
  private outside(c: AcpToolCall, m: AcpMapped): string[] {
    if (isOwnTool(c)) return [];
    const call = this.request(c, m, 'enforced');
    const unshown = c.kind === 'execute' && !['command', 'cmd', 'commands', 'script'].some((k) => c.rawInput[k]);
    if (unshown && this.d.gate === 'hooks') return [];
    // Gemini CLI's title is the command itself (see map).
    if (unshown && m.titleCommand && this.d.agent === 'gemini') call.rawInput.input = { command: c.title };
    return this.d.p.outsideProject(call);
  }

  /** Before an action: the agent asked, and waits for this answer. */
  private async adjudicate(c: AcpToolCall): Promise<'accept' | 'decline'> {
    const { p, say, gate } = this.d;
    let m = this.map(c);
    if (m.titleCommand) {
      const t = classifyCommand(m.titleCommand);
      // With a hook, the hook reads the real command next, so the title only has to be good enough to ask one clear question instead of two.
      if (gate === 'hooks' && t.effects.length) m = { ...m, effects: t.effects, opaque: t.opaque };
      // Without one the call stays held as something that cannot be read, but a title that already says something forbidden is refused outright.
      else if (t.effects.length && p.wouldDecide(this.request(c, { ...m, effects: t.effects, opaque: t.opaque }, 'enforced')).decision === 'deny') { say(`[declined] ${m.titleCommand.slice(0, 200)}: the policy does not allow it`); return 'decline'; }
    }
    const what = this.what(c, m);
    // Before any shortcut: a read, or a hook's record of another call, must not let a call leave an isolated project.
    const outside = this.outside(c, m);
    if (outside.length) { p.preAction(this.request(c, m, 'enforced')); say(`[declined] ${what}: this project is isolated: ${outside.join('; ').slice(0, 200)}`); return 'decline'; }
    if (this.d.readOnly && !m.readOnly) { say(`[declined] ${what}: this run may only read`); return 'decline'; }
    if (m.readOnly && isOwnTool(c)) return 'accept';
    // The hook already decided exactly this action. Asking again would hold it twice. The record is not spent by the question: Hermes asks under one
    // call id and then acts under another, and the hook decides every action itself in any case.
    if (gate === 'hooks' && this.hookRecord(m, true, false)) return 'accept';
    const call = this.request(c, m, 'enforced');
    const first = p.preAction(call);
    if (first.decision === 'allow') return 'accept';
    if (first.decision !== 'request_approval') { say(`[declined] ${what}: ${first.reasons.join('; ').slice(0, 200)}`); return 'decline'; }
    say(`[waiting for your approval ${first.approvalIds.join(', ')}] ${what}`);
    const deadline = Date.now() + (this.d.approvalWaitMs ?? 10 * 60_000);
    while (this.d.isRunning() && Date.now() < deadline) {
      await sleep(this.d.approvalPollMs ?? 1000);
      const views = first.approvalIds.map((id) => { const a = p.state().approvals.get(id); return a ? approvalView(a, new Date()) : 'expired'; });
      if (views.some((v) => v === 'denied' || v === 'revoked' || v === 'expired' || v === 'consumed')) { say(`[declined] ${what}`); return 'decline'; }
      if (!views.every((v) => v === 'approved')) continue;
      if (gate === 'hooks') {
        // The hook runs next and spends the approval. If it turns out it did not, the approval is spent when the action is reported done.
        this.unspent.set(c.toolCallId, () => { if (!this.hookRecord(m, false)) p.preAction(call); });
        return 'accept';
      }
      return p.preAction(call).decision === 'allow' ? 'accept' : 'decline';
    }
    return 'decline';
  }

  /** The agent began an action without asking. */
  private judgeUnasked(c: AcpToolCall): void {
    const { p, say, gate } = this.d;
    let m = this.map(c);
    if (!this.d.isRunning()) return;
    let outside: string[];
    try { outside = this.outside(c, m); } catch (err) { this.stopFor(c, m, `it could not be checked (${(err as Error).message.slice(0, 120)})`); return; }
    if (outside.length) {
      // With a hook, a call that did not complete was stopped by it.
      if (!(gate === 'hooks' && c.status !== 'completed')) this.stopFor(c, m, `this project is isolated: ${outside.join('; ')}`);
      return;
    }
    if (m.readOnly) return;
    // The hook saw the real command. The title is only used to find the hook's record of it.
    if (gate === 'hooks' && m.titleCommand) { const t = classifyCommand(m.titleCommand); const asTitled = { ...m, effects: t.effects, opaque: t.opaque }; if (this.hookRecord(asTitled, false, false)) m = asTitled; }
    try {
      // The hook refused it and the agent did not report it done: the gate worked, and there is nothing to stop.
      if (gate === 'hooks' && c.status !== 'completed' && this.hookRecord(m, false, true, true)) return;
      if (gate === 'hooks' && this.hookRecord(m, false)) { if (this.d.readOnly) this.stopFor(c, m, 'this run may only read'); return; }
      const call = this.request(c, m, 'observed-only');
      const would = p.wouldDecide(call);
      if (this.d.readOnly) { this.stopFor(c, m, 'this run may only read'); return; }
      if (would.decision === 'allow') { p.preAction(call); say(`[did not ask] ${this.what(c, m)}`); return; }
      this.stopFor(c, m, would.reasons.join('; ') || 'the policy does not allow it');
    } catch (err) { this.stopFor(c, m, `it could not be checked (${(err as Error).message.slice(0, 120)})`); }
  }

  private stopFor(c: AcpToolCall, m: AcpMapped, why: string): void {
    this.unaskedStops++;
    this.stopReason ??= `${agentName(this.d.agent)} did something without asking that needed a decision first: ${this.what(c, m)} (${why}). The run was ended. Check what changed.`;
    this.d.say(`[stopped: did not ask] ${this.what(c, m)}: ${why.slice(0, 200)}`);
    try { this.d.p.store.append({ type: 'run.unasked-action', actor: { kind: 'system', runtime: this.d.agent }, payload: { tool: c.name || c.title.slice(0, 200), kind: c.kind, effects: m.effects.map((e) => ({ kind: e.kind, target: e.target.slice(0, 500) })), reason: why.slice(0, 500), gate: this.d.gate, prevented: false } }); } catch { /* project closed */ }
    this.client.kill();
  }

  private onTool(c: AcpToolCall, phase: 'started' | 'completed' | 'failed'): void {
    const m = this.map(c);
    if (phase === 'started') { this.d.say(`[tool ${c.kind}] ${c.title || c.name}`.replace(/\s+/g, ' ').slice(0, 400)); return; }
    const accepted = this.accepted.get(c.toolCallId);
    this.accepted.delete(c.toolCallId);
    if (phase === 'failed') { this.unspent.delete(c.toolCallId); this.d.say(`[tool ${c.kind} did not succeed] ${c.title || c.name}`.slice(0, 400)); return; }
    const spendApproval = this.unspent.get(c.toolCallId);
    spendApproval?.();
    this.unspent.delete(c.toolCallId);
    if (accepted && !spendApproval) this.hookRecord(accepted, false);
    // With hooks, the agent's after-action hook reports what changed. Without them this is the only look at it.
    if (m.readOnly || this.d.gate === 'hooks') return;
    try {
      const r = this.d.p.postAction({ runtime: this.d.agent, ...(this.sessionId ? { sessionId: this.sessionId } : {}), cwd: this.d.cwd, tool: `acp:${m.tool}`, effects: m.effects });
      if (r.mismatches.length) this.d.say(`[unauthorized change] ${r.mismatches.map((x) => x.path).join(', ')}`.slice(0, 400));
    } catch { /* project closed */ }
  }

  stop(): void { void this.client.cancel(); }
  /** For shutdown, which cannot wait: ends the agent and everything it started, now. */
  killNow(): void { this.client.kill(); }

  async run(prompt: string): Promise<AcpRunResult> {
    const end = (outcome: AcpRunResult['outcome'], reason?: string): AcpRunResult => ({ outcome, sessionId: this.sessionId, exitCode: this.client.exitCode, ...(reason ? { reason } : {}), unaskedStops: this.unaskedStops, model: this.client.currentModel, agentVersion: this.client.agentInfo?.version || null });
    const slow = setTimeout(() => this.d.say(`[starting] ${agentName(this.d.agent)} is still getting ready. The first start in a project can take a few minutes.`), 15_000);
    try {
      await this.client.start(this.d.resume);
      clearTimeout(slow);
      this.d.onModels(this.client.models, this.client.currentModel);
      const s: StopReason = await this.client.prompt(prompt);
      this.client.settle();
      if (this.stopReason) return end('failed', this.stopReason);
      if (s === 'end_turn') return end('finished');
      if (s === 'cancelled') return end('stopped');
      return end('failed', s === 'refusal' ? 'The agent refused the request' : s === 'max_tokens' ? 'The agent reached its token limit before it finished' : s === 'max_turn_requests' ? 'The agent reached its own step limit before it finished' : 'The agent ended without saying why');
    } catch (err) {
      this.client.settle();
      const code = (err as AcpError).code;
      return end('failed', this.stopReason ?? (code === 'sign-in' ? 'SIGN_IN' : (err as Error).message));
    } finally { clearTimeout(slow); this.client.kill(); }
  }
}
