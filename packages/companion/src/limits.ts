// Usage limits: what a provider said about when one resets, and the one record per runtime that is kept after a run actually hit it (docs/product/VOICE_LIMITS_AUTOSTART.md,
// section 2). Everything from a provider or a file is untrusted. A reset time that cannot be read, is already past or is more than 8 days ahead is unknown; none is guessed.
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type LimitSource = 'provider' | 'message' | 'person' | null;
/** Times are milliseconds since 1970. */
export interface LimitRecord {
  runtime: string; hitAt: number; resetsAt: number | null; source: LimitSource; notifiedAt: number | null;
  /** When the provider last still refused past the recorded reset, and when the limit then counts as over for the queue. */
  refusedAt?: number; freeAt?: number;
}
/** A refusal older than this when use is found allowed means this computer was not looking in between. */
const STILL_WATCHING_MS = 2 * 3_600_000;
/** The reset the queue is given: a task does not expire for the time the provider went on refusing. */
export const queueReset = (r: LimitRecord): number | null => (r.resetsAt === null ? null : Math.max(r.resetsAt, r.freeAt ?? 0));

export const MAX_RESET_AHEAD_MS = 8 * 24 * 3_600_000;
/** A limit counts as reset this long after its reset time. */
export const RESET_GRACE_MS = 60_000;

/** A reset time in milliseconds that is still ahead and no more than 8 days ahead, or null. */
export function validReset(ms: unknown, now = Date.now()): number | null {
  return typeof ms === 'number' && Number.isFinite(ms) && ms > now && ms - now <= MAX_RESET_AHEAD_MS ? Math.round(ms) : null;
}
const fromSeconds = (s: unknown, now: number): number | null => (typeof s === 'number' ? validReset(s * 1000, now) : null);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);
const latest = (times: (number | null)[]): number | null => times.reduce<number | null>((a, b) => (b !== null && (a === null || b > a) ? b : a), null);

export const isReset = (r: LimitRecord, now = Date.now()): boolean => r.resetsAt !== null && now >= r.resetsAt + RESET_GRACE_MS;

export interface ClaudeRateLimit { status: 'allowed' | 'allowed_warning' | 'rejected'; /** The reset of the rejected or exhausted window (the latest, when several are), or null. */ resetsAt: number | null }

/** One line (or parsed event) of a Claude run. Null unless it is a `rate_limit_event` with a known status. Only `status` says a limit was hit; `overageStatus` does not. */
export function parseClaudeRateLimit(line: unknown, now = Date.now()): ClaudeRateLimit | null {
  let event = line;
  if (typeof line === 'string') {
    if (!line.includes('rate_limit_event')) return null;
    try { event = JSON.parse(line); } catch { return null; }
  }
  const e = obj(event);
  const info = e?.type === 'rate_limit_event' ? obj(e.rate_limit_info) : null;
  const status = info?.status;
  if (!info || (status !== 'allowed' && status !== 'allowed_warning' && status !== 'rejected')) return null;
  const times = Object.values(obj(info.unifiedWindows) ?? {}).map((v) => {
    const w = obj(v);
    return w && (w.status === 'rejected' || (typeof w.utilization === 'number' && w.utilization >= 1)) ? fromSeconds(w.resetsAt, now) : null;
  });
  if (status === 'rejected') times.push(fromSeconds(info.resetsAt, now));
  return { status, resetsAt: latest(times) };
}

export interface CodexRateLimits { /** Codex's own answer; null when it did not give one. Never worked out from percentages. */ ordinaryUsageAllowed: boolean | null; /** The reset of the exhausted window (the latest, when both are), or null. */ resetsAt: number | null }

/** The raw result of `account/rateLimits/read`. Null when it holds neither a window nor an answer about ordinary use. */
export function parseCodexRateLimits(result: unknown, now = Date.now()): CodexRateLimits | null {
  const top = obj(result);
  const limits = obj(top?.rateLimits);
  const windows = [obj(limits?.primary), obj(limits?.secondary)].filter((w) => w !== null);
  const said = limits?.ordinaryUsageAllowed ?? top?.ordinaryUsageAllowed;
  const ordinaryUsageAllowed = typeof said === 'boolean' ? said : null;
  if (!windows.length && ordinaryUsageAllowed === null) return null;
  return { ordinaryUsageAllowed, resetsAt: latest(windows.map((w) => (typeof w.usedPercent === 'number' && w.usedPercent >= 100 ? fromSeconds(w.resetsAt, now) : null))) };
}

const UNIT_MS = { s: 1000, m: 60_000, h: 3_600_000 } as const;
/** A reset time from error text, only for `limit reached|<epoch seconds>` and `try again in N seconds|minutes|hours`. A compound wait ("2 hours 30 minutes") is not read. */
export function parseResetFromText(text: string, now = Date.now()): number | null {
  const at = /limit reached\|(\d{10})(?![\d.])/i.exec(text);
  if (at) return fromSeconds(Number(at[1]), now);
  const wait = /\btry again in (\d{1,7}) ?(seconds?|minutes?|hours?)\b(?!(?:\s|,|and)*\d)/i.exec(text);
  return wait ? validReset(now + Number(wait[1]) * UNIT_MS[wait[2]![0]!.toLowerCase() as keyof typeof UNIT_MS], now) : null;
}

/** A provider saying a usage, rate or quota limit was reached. Matched on the agent's own error text. A token limit on one answer is not one. */
export const isUsageLimitText = (raw: string): boolean =>
  /usage limit|rate[ -]?limit|limit (?:has been )?reached|reached (?:your|the|its) (?:\w+ )?limit|try again (?:at|in|after)|\b429\b|quota|too many requests/i
    .test(raw.replace(/reached its token limit before it finished/gi, ''));

const RUNTIME = /^[\w.-]{1,64}$/;
const time = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
function readRecord(v: unknown): LimitRecord | null {
  const r = obj(v);
  if (!r || typeof r.runtime !== 'string' || !RUNTIME.test(r.runtime) || !time(r.hitAt)) return null;
  const resetsAt = time(r.resetsAt) ? r.resetsAt : null;
  const source = resetsAt !== null && (r.source === 'provider' || r.source === 'message' || r.source === 'person') ? r.source : null;
  return { runtime: r.runtime, hitAt: r.hitAt, resetsAt, source, notifiedAt: time(r.notifiedAt) ? r.notifiedAt : null, ...(time(r.refusedAt) ? { refusedAt: r.refusedAt } : {}), ...(time(r.freeAt) ? { freeAt: r.freeAt } : {}) };
}

/** `<home>/limits.json`. Read from disk on every call, so a restart or a second companion sees the same records. A file that cannot be read holds no records. */
export class LimitStore {
  private readonly path: string;
  constructor(private readonly home: string) { this.path = join(home, 'limits.json'); }

  all(): LimitRecord[] {
    let list: unknown;
    try { list = obj(JSON.parse(readFileSync(this.path, 'utf8')))?.limits; } catch { return []; }
    const byRuntime = new Map<string, LimitRecord>();
    for (const v of Array.isArray(list) ? list : []) { const r = readRecord(v); if (r) byRuntime.set(r.runtime, r); }
    return [...byRuntime.values()];
  }
  get(runtime: string): LimitRecord | null { return this.all().find((r) => r.runtime === runtime) ?? null; }

  private save(records: LimitRecord[]): void {
    mkdirSync(this.home, { recursive: true });
    const tmp = `${this.path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ v: 1, limits: records }, null, 1), { mode: 0o600 });
    try { chmodSync(tmp, 0o600); } catch { /* not supported on this file system */ }
    renameSync(tmp, this.path);
  }
  private put(record: LimitRecord): LimitRecord {
    this.save([...this.all().filter((r) => r.runtime !== record.runtime), record]);
    return record;
  }

  /** A run hit a limit. When this hit gives no time, a time already known and still ahead is kept. */
  hit(runtime: string, reset: { resetsAt: number | null; source: 'provider' | 'message' } | null = null, now = Date.now()): LimitRecord {
    if (!RUNTIME.test(runtime)) throw new Error('Not a runtime id');
    const given = validReset(reset?.resetsAt, now);
    const old = this.get(runtime);
    const kept = given === null ? validReset(old?.resetsAt, now) : null;
    return this.put({ runtime, hitAt: now, resetsAt: given ?? kept, source: given !== null ? reset!.source : kept !== null ? old!.source : null, notifiedAt: null });
  }
  /** A new reset time for a limit already on record (the person's, or the provider's when it still says no). Null, and nothing changes, without a record or with an unusable time. */
  setReset(runtime: string, resetsAt: number, source: 'provider' | 'person', now = Date.now()): LimitRecord | null {
    const old = this.get(runtime);
    const at = validReset(resetsAt, now);
    return old && at !== null ? this.put({ ...old, resetsAt: at, source, notifiedAt: null }) : null;
  }
  markNotified(runtime: string, now = Date.now()): LimitRecord | null {
    const old = this.get(runtime);
    if (!old) return null;
    const freeAt = old.refusedAt === undefined ? undefined : now - old.refusedAt <= STILL_WATCHING_MS ? now - RESET_GRACE_MS : old.refusedAt;
    return this.put({ ...old, notifiedAt: now, ...(freeAt === undefined ? {} : { freeAt }) });
  }
  /** The provider was asked after the reset and still says no. */
  refused(runtime: string, now = Date.now()): void {
    const old = this.get(runtime);
    if (old) this.put({ ...old, refusedAt: now });
  }
  /** A later run of the runtime succeeded. */
  clear(runtime: string): void {
    const records = this.all();
    if (records.some((r) => r.runtime === runtime)) this.save(records.filter((r) => r.runtime !== runtime));
  }
}
