// Usage limits and the queue as the desktop shows them (docs/product/VOICE_LIMITS_AUTOSTART.md, sections 2 and 3). Pure, so it is testable in node.

export interface LimitRecord { runtime: string; hitAt: number; resetsAt: number | null; source: 'provider' | 'message' | 'person' | null; notifiedAt: number | null }
export interface QueuedTask { id: string; runtime: string; projectId: string | null; projectName: string | null; prompt?: string; autoStart: boolean; source: 'desktop' | 'phone'; createdAt: number; state: 'waiting' | 'ready' | 'started' | 'cancelled' | 'expired' | 'failed'; note?: string }
export interface LimitsView { limits: LimitRecord[]; queue: QueuedTask[]; autoStart: boolean; queueError?: string }

export const MAX_AHEAD_MS = 8 * 24 * 3_600_000;
export const agentName = (id: string): string => (id === 'claude-code' ? 'Claude Code' : id === 'codex' ? 'Codex' : id);

/** The companion starts only these by itself; a task for any other agent waits for a tap. */
export const startsByItself = (view: { autoStart: boolean } | null | undefined, runtime: string): boolean => !!view?.autoStart && (runtime === 'claude-code' || runtime === 'codex');

export const asView = (v: any): LimitsView => ({ limits: Array.isArray(v?.limits) ? v.limits : [], queue: Array.isArray(v?.queue) ? v.queue : [], autoStart: v?.autoStart === true, ...(v?.queueError ? { queueError: String(v.queueError) } : {}) });

export const isOpen = (t: QueuedTask): boolean => t.state === 'waiting' || t.state === 'ready';
/** Everything still open, then the last few that ended without being cancelled: an expired or failed task must not just vanish. */
export const shownTasks = (queue: QueuedTask[], finished = 3): QueuedTask[] => [...queue.filter(isOpen), ...queue.filter((t) => !isOpen(t) && t.state !== 'cancelled').slice(-finished).reverse()];

export function countdown(ms: number): string {
  if (ms < 60_000) return 'under a minute';
  const min = Math.ceil(ms / 60_000);
  const d = Math.floor(min / 1440); const h = Math.floor((min % 1440) / 60); const m = min % 60;
  return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : `${m} min`;
}

/** In the browser's own time zone and format. */
export const localTime = (ms: number): string => new Date(ms).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export function resetLine(r: LimitRecord, now: number): string {
  if (r.resetsAt === null) return 'Reset time unknown.';
  return r.resetsAt > now ? `Resets ${localTime(r.resetsAt)}, in ${countdown(r.resetsAt - now)}.` : `Reset time ${localTime(r.resetsAt)} has passed.`;
}

/** The value of a datetime-local field (local time), or null when it is not ahead and within 8 days. */
export function parseResetInput(value: string, now: number): number | null {
  const ms = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(ms) && ms > now && ms - now <= MAX_AHEAD_MS ? ms : null;
}
