// The queue of tasks waiting for a usage limit to reset (docs/product/VOICE_LIMITS_AUTOSTART.md, section 3). It knows nothing about the companion: the clock, the start function,
// the checks and the notification are handed in. One run per thing the person queued, never more:
//   - every way out of waiting/ready first creates <home>/queue-consumed/<id> with an exclusive create, so a crash, a second tick or a second companion cannot use a task twice
//   - a start that throws marks the task failed; nothing here ever puts a task back
//   - queue.json is not trusted: a task starts only if it still matches what was written to the project's log when it was queued
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const QUEUE_MAX_WAITING = 5;
export const QUEUE_RESET_GRACE_MS = 60_000;
export const QUEUE_EXPIRY_MS = 2 * 3_600_000;
const PROMPT_MAX = 20_000;
const KEEP_FINISHED = 50;
/** How long whoever claimed a task has to write what became of it, before another companion may call it lost. */
export const CLAIM_SETTLE_MS = 60_000;

export type QueueState = 'waiting' | 'ready' | 'started' | 'cancelled' | 'expired' | 'failed';
export type QueuePolicy = 'standard' | 'read-only';
export type QueueSource = 'desktop' | 'phone';
export interface QueueInput { project: string; runtime: string; prompt: string; policy: QueuePolicy; sessionId?: string; autoStart: boolean; source: QueueSource }
export interface QueuedTask extends Omit<QueueInput, 'prompt'> { id: string; prompt?: string; createdAt: number; state: QueueState; note?: string; runId?: string }
/** What the project's log holds for a queued task (the data of its `queue.added` event). */
export interface QueueAdded { id: string; sha256: string; runtime: string; policy: QueuePolicy; sessionId?: string; autoStart: boolean; source: QueueSource }
export type QueueResets = Readonly<Record<string, { resetsAt: number | null } | undefined>>;
export interface QueueEvent { kind: 'started' | 'ready' | 'expired' | 'failed'; task: QueuedTask }

export interface QueueDeps {
  home: string;
  now?: () => number;
  /** The same path a click takes. It is called at most once for a task. `by` is who tapped, and is absent at a reset. */
  start: (task: QueuedTask & { prompt: string }, by?: QueueSource) => { runId: string } | Promise<{ runId: string }>;
  autoStartOn: () => boolean;
  approvalPending: (task: QueuedTask) => boolean;
  runCapFull: (task: QueuedTask) => boolean;
  /** The session the task would continue still has a run going. */
  sessionBusy?: (task: QueuedTask) => boolean;
  /** Why the task's project must not be worked in (archived or removed), or null. */
  projectAway?: (task: QueuedTask) => string | null;
  phoneMayStart: () => boolean;
  /** Appends the `queue.added` event to the project's log. If it throws, nothing is queued. */
  recordAdded: (project: string, added: QueueAdded) => void;
  /** Reads it back from that project's log; null if the log has none for this id. */
  readAdded: (project: string, id: string) => QueueAdded | null;
  notify: (event: QueueEvent) => void;
}

export class QueueUnavailable extends Error {}
export class QueueRefused extends Error {
  constructor(readonly code: 'invalid' | 'full' | 'duplicate' | 'auto-start-off' | 'phone-not-allowed' | 'run-cap' | 'not-found' | 'not-waiting' | 'project-archived', message: string) { super(message); }
}

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const ID = /^q_[0-9a-f]{32}$/;
const STATES: readonly string[] = ['waiting', 'ready', 'started', 'cancelled', 'expired', 'failed'];
const live = (t: QueuedTask) => t.state === 'waiting' || t.state === 'ready';
const text = (v: unknown) => typeof v === 'string' && v.length > 0;

function validInput(t: Partial<QueueInput>): boolean {
  return text(t.project) && text(t.runtime) && (t.policy === 'standard' || t.policy === 'read-only') && (t.sessionId === undefined || text(t.sessionId))
    && typeof t.autoStart === 'boolean' && (t.source === 'desktop' || t.source === 'phone');
}
const validPrompt = (p: unknown): p is string => typeof p === 'string' && p.trim().length > 0 && p.length <= PROMPT_MAX;
function validTask(v: unknown): v is QueuedTask {
  const t = v as QueuedTask;
  return !!t && typeof t === 'object' && typeof t.id === 'string' && ID.test(t.id) && validInput(t) && Number.isFinite(t.createdAt) && STATES.includes(t.state) && (!live(t) || validPrompt(t.prompt));
}

export const AUTO_START_AGENTS: readonly string[] = ['claude-code', 'codex'];

export class TaskQueue {
  private readonly path: string;
  private chain: Promise<unknown> = Promise.resolve();
  private readonly now: () => number;

  constructor(private readonly deps: QueueDeps) {
    this.path = join(deps.home, 'queue.json');
    this.now = deps.now ?? Date.now;
  }

  list(): QueuedTask[] { return this.load(); }

  add(input: QueueInput): QueuedTask {
    if (!validInput(input) || !validPrompt(input.prompt)) throw new QueueRefused('invalid', `A queued task needs a project, an agent and a prompt of at most ${PROMPT_MAX} characters.`);
    if (input.autoStart && !this.deps.autoStartOn()) throw new QueueRefused('auto-start-off', 'Auto-start is off. Turn it on in the dashboard, or queue the task to start by hand.');
    if (input.autoStart && input.source === 'phone' && !this.deps.phoneMayStart()) throw new QueueRefused('phone-not-allowed', 'This computer does not let a phone start agents.');
    const tasks = this.load();
    const open = tasks.filter(live);
    if (open.length >= QUEUE_MAX_WAITING) throw new QueueRefused('full', `At most ${QUEUE_MAX_WAITING} tasks can wait. Cancel one first.`);
    if (open.some((t) => t.project === input.project && t.runtime === input.runtime)) throw new QueueRefused('duplicate', 'A task for this agent is already waiting in this project.');
    const { project, runtime, prompt, policy, sessionId, source } = input;
    // Only these two may start by themselves. Other makers' terms limit automated use, so their tasks wait for a tap.
    const autoStart = input.autoStart && AUTO_START_AGENTS.includes(runtime);
    const task: QueuedTask = { id: `q_${randomUUID().replaceAll('-', '')}`, project, runtime, prompt, policy, ...(sessionId ? { sessionId } : {}), autoStart, source, createdAt: this.now(), state: 'waiting' };
    this.deps.recordAdded(project, { id: task.id, sha256: sha256(prompt), runtime, policy, ...(sessionId ? { sessionId } : {}), autoStart, source });
    this.save([...tasks, task]);
    return task;
  }

  cancel(id: string): QueuedTask {
    const task = this.open(id);
    if (!this.claim(id)) throw new QueueRefused('not-waiting', 'This task has already been used, so it cannot be cancelled.');
    return this.settle(task, 'cancelled');
  }

  /** The person's one tap. It does not wait for the reset; `by` is who tapped. */
  start(id: string, by: QueueSource): Promise<QueuedTask> {
    return this.serial(async () => {
      const task = this.open(id);
      if (by === 'phone' && !this.deps.phoneMayStart()) throw new QueueRefused('phone-not-allowed', 'This computer does not let a phone start agents.');
      if (this.deps.runCapFull(task)) throw new QueueRefused('run-cap', 'Too many agents are running. The task is still queued.');
      const away = this.deps.projectAway?.(task);
      if (away) throw new QueueRefused('project-archived', `Not started: ${away}. The task is still queued.`);
      const problem = this.mismatch(task);
      if (!this.claim(id)) {
        const other = this.alreadyUsed(id);
        if (other) return other;
        throw new QueueRefused('not-waiting', 'This task is being used right now. Check the runs.');
      }
      return problem ? this.settle(task, 'failed', problem) : this.run(task, by);
    });
  }

  /** The limit ended some other way than at its reset (a later run succeeded): what still waits is handed back to the person. Nothing is started. */
  release(runtime: string): Promise<QueueEvent[]> {
    return this.serial(async () => this.load().filter((t) => t.state === 'waiting' && t.runtime === runtime).map((t) => ({ kind: 'ready' as const, task: this.update(t.id, { state: 'ready', note: 'A run of this agent succeeded, so the limit is over. Start it when you are ready.' }) })));
  }

  /** Call on a timer with the known reset times. A task whose agent has no time keeps waiting. A file that cannot be read starts nothing. */
  tick(resets: QueueResets): Promise<QueueEvent[]> {
    return this.serial(async () => {
      const events: QueueEvent[] = [];
      let ids: string[];
      try { ids = this.load().filter((t) => t.state === 'waiting').map((t) => t.id); } catch { return events; }
      for (const id of ids) {
        try {
          const event = await this.fire(id, resets);
          if (!event) continue;
          events.push(event);
          try { this.deps.notify(event); } catch { /* a lost notification changes nothing about the task */ }
        } catch { /* a check or the disk failed before the task was used: it stays as it is, and the next tick looks again */ }
      }
      return events;
    });
  }

  private async fire(id: string, resets: QueueResets): Promise<QueueEvent | null> {
    const task = this.load().find((t) => t.id === id); // read again: it may have been cancelled while an earlier one was starting
    if (!task || task.state !== 'waiting') return null;
    const resetsAt = Object.hasOwn(resets, task.runtime) ? resets[task.runtime]?.resetsAt : null;
    const now = this.now();
    if (typeof resetsAt !== 'number' || !Number.isFinite(resetsAt) || now < resetsAt + QUEUE_RESET_GRACE_MS) return null;
    if (task.createdAt > resetsAt + QUEUE_RESET_GRACE_MS) return null; // queued after that reset: it waits for the next one

    const spent = (): QueueEvent | null => { const t = this.alreadyUsed(id); return t?.state === 'failed' ? { kind: 'failed', task: t } : null; };
    if (now - resetsAt > QUEUE_EXPIRY_MS) {
      return this.claim(id) ? { kind: 'expired', task: this.settle(task, 'expired', 'The limit reset more than 2 hours before this computer could act, so it was not started.') } : spent();
    }
    // Before the log is read: a removed project has none to read, and its task must not wait unseen.
    const away = this.deps.projectAway?.(task);
    if (away) return { kind: 'ready', task: this.update(id, { state: 'ready', note: `Not started: ${away}.` }) };
    const problem = this.mismatch(task);
    if (problem) return this.claim(id) ? { kind: 'failed', task: this.settle(task, 'failed', problem) } : spent();

    const hold = !task.autoStart ? 'The limit has reset. Start it when you are ready.'
      : !this.deps.autoStartOn() ? 'Not started: auto-start is off.'
      : task.source === 'phone' && !this.deps.phoneMayStart() ? 'Not started: a phone may no longer start agents.'
      : this.deps.approvalPending(task) ? 'Not started: an approval is waiting in this project.'
      : this.deps.runCapFull(task) ? 'Not started: too many agents are running.'
      : this.deps.sessionBusy?.(task) ? 'Not started: that session still has a run going.'
      : null;
    if (hold) return { kind: 'ready', task: this.update(id, { state: 'ready', note: hold }) };
    if (!this.claim(id)) return spent();
    const done = await this.run(task);
    return { kind: done.state === 'started' ? 'started' : 'failed', task: done };
  }

  /** Only after claim(). The record says "started" and drops the prompt BEFORE the start, so a crash in between leaves nothing to start again. */
  private async run(task: QueuedTask, by?: QueueSource): Promise<QueuedTask> {
    const prompt = task.prompt!;
    this.settle(task, 'started');
    try {
      const { runId } = await this.deps.start({ ...task, prompt }, by);
      return this.update(task.id, { state: 'started', runId });
    } catch (e) {
      return this.update(task.id, { state: 'failed', note: `It could not be started, and it will not be tried again: ${(e instanceof Error ? e.message : String(e)).slice(0, 300)}` });
    }
  }

  /**
   * The claim was someone else's. What they wrote stands. A task still waiting is left alone while they may be about to write (null), and
   * marked failed only once the claim is old: they ended between claiming and writing.
   */
  private alreadyUsed(id: string): QueuedTask | null {
    const task = this.load().find((t) => t.id === id);
    if (!task || !live(task)) return task ?? null;
    if (Date.now() - statSync(join(this.deps.home, 'queue-consumed', id)).mtimeMs < CLAIM_SETTLE_MS) return null;
    return this.settle(task, 'failed', 'This task had already been used. Check the runs before queueing it again.');
  }

  private mismatch(task: QueuedTask): string | null {
    const a = this.deps.readAdded(task.project, task.id);
    const same = !!a && a.id === task.id && a.sha256 === sha256(task.prompt!) && a.runtime === task.runtime && a.policy === task.policy && a.sessionId === task.sessionId
      && a.autoStart === task.autoStart && a.source === task.source;
    return same ? null : "The stored task does not match the project's log, so it was not started.";
  }

  private open(id: string): QueuedTask {
    const task = this.load().find((t) => t.id === id);
    if (!task) throw new QueueRefused('not-found', 'There is no such queued task.');
    if (!live(task)) throw new QueueRefused('not-waiting', `This task is already ${task.state}.`);
    return task;
  }

  /** True for exactly one caller, ever, across processes. The id has been checked against ID, so it is safe as a file name. */
  private claim(id: string): boolean {
    const dir = join(this.deps.home, 'queue-consumed');
    mkdirSync(dir, { recursive: true });
    try { writeFileSync(join(dir, id), '', { flag: 'wx', mode: 0o600 }); return true; } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false;
      throw e;
    }
  }

  private settle(task: QueuedTask, state: QueueState, note?: string): QueuedTask { return this.update(task.id, { state, note }); }

  private update(id: string, patch: { state: QueueState; note?: string; runId?: string }): QueuedTask {
    const tasks = this.load();
    const i = tasks.findIndex((t) => t.id === id);
    if (i < 0) throw new QueueUnavailable('The queued task is no longer in the queue file.');
    const next: QueuedTask = { ...tasks[i]!, ...patch };
    if (next.note === undefined) delete next.note;
    if (!live(next)) delete next.prompt;
    tasks[i] = next;
    this.save(tasks);
    return next;
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const result = this.chain.then(work);
    this.chain = result.catch(() => undefined);
    return result;
  }

  private load(): QueuedTask[] {
    if (!existsSync(this.path)) return [];
    let parsed: unknown;
    try { parsed = JSON.parse(readFileSync(this.path, 'utf8')); } catch { throw new QueueUnavailable('The queue file could not be read, so nothing was started.'); }
    const f = parsed as { v?: unknown; tasks?: unknown };
    if (!f || f.v !== 1 || !Array.isArray(f.tasks) || !f.tasks.every(validTask) || new Set(f.tasks.map((t: QueuedTask) => t.id)).size !== f.tasks.length) {
      throw new QueueUnavailable('The queue file is not in the expected form, so nothing was started.');
    }
    return f.tasks as QueuedTask[];
  }

  private save(tasks: QueuedTask[]): void {
    let drop = tasks.filter((t) => !live(t)).length - KEEP_FINISHED;
    const kept = tasks.filter((t) => live(t) || drop-- <= 0);
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ v: 1, tasks: kept }), { mode: 0o600 });
    try { chmodSync(tmp, 0o600); } catch { /* not supported on this file system */ }
    renameSync(tmp, this.path);
  }
}
