// The computer publishes snapshots for only its most recently used projects. An open project screen asks for the others itself.
import type { Snapshot } from './mobile-backend';

/** A published snapshot is written again at least every 5 minutes. One older than this is no longer being published. */
export const FRESH_MS = 6 * 60_000;
export const POLL_MS = 15_000;
/** Time for a stored or published snapshot to arrive before the computer is asked. */
export const FIRST_ASK_MS = 1500;

export const newest = (a: Snapshot | null, b: Snapshot | null): Snapshot | null => (!a ? b : !b || Date.parse(a.generatedAt) >= Date.parse(b.generatedAt) ? a : b);

/** Asks the computer for the project while what was published is missing or old, and the page is in view. Returns how to stop. */
export function keepCurrent(ask: () => Promise<any>, publishedAt: () => string | undefined, got: (s: Snapshot) => void, failed: (e: Error) => void, hidden: () => boolean = () => document.hidden): () => void {
  let stopped = false; let flying = false;
  const tick = async () => {
    if (stopped || flying || hidden() || Date.now() - Date.parse(publishedAt() ?? '') < FRESH_MS) return;
    flying = true;
    try { const body = await ask(); if (!stopped) got({ body, generatedAt: String(body?.generatedAt ?? new Date().toISOString()), stale: false }); }
    catch (e) { if (!stopped) failed(e as Error); }
    finally { flying = false; }
  };
  const first = setTimeout(() => void tick(), FIRST_ASK_MS);
  const every = setInterval(() => void tick(), POLL_MS);
  return () => { stopped = true; clearTimeout(first); clearInterval(every); };
}

/** The desktop's project list: a folder opened from a phone adds a project while the page is open. */
export const PROJECTS_POLL_MS = 5000;
const listKey = (rows: any[]): string => rows.map((p) => `${p.id}:${!!p.archived}:${!!p.missing}`).join();
export function watchProjects(ask: () => Promise<any[]>, shown: any[], changed: (rows: any[]) => void, hidden: () => boolean = () => document.hidden): () => void {
  let stopped = false;
  const every = setInterval(() => { if (!hidden()) void ask().then((rows) => { if (!stopped && listKey(rows) !== listKey(shown)) changed(rows); }).catch(() => undefined); }, PROJECTS_POLL_MS);
  return () => { stopped = true; clearInterval(every); };
}
