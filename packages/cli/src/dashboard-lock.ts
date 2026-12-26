import { mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { uptime } from 'node:os';
import { join } from 'node:path';

/** One dashboard per AgentOnTrack home: two would each start a phone link and answer the same requests. */
export interface DashboardLock { pid: number; bootAt: number; startedAt: string }
export const lockPath = (home: string) => join(home, 'dashboard.lock');
const BEAT_MS = 30_000;
/** A process id is reused, so a live one is not enough: a running dashboard also touches its lock, and a restart of the computer ends every lock. */
const STALE_AFTER_MS = 3 * 60_000;

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } };
const bootTime = () => Date.now() - uptime() * 1000;

/** The dashboard that is running now, or null when there is none or its lock is left over. */
export function runningDashboard(home: string): DashboardLock | null {
  try {
    const file = lockPath(home);
    const lock = JSON.parse(readFileSync(file, 'utf8')) as DashboardLock;
    if (!Number.isInteger(lock.pid) || lock.pid <= 0 || !alive(lock.pid)) return null;
    if (Math.abs(lock.bootAt - bootTime()) > 2 * 60_000 || Date.now() - statSync(file).mtimeMs > STALE_AFTER_MS) return null;
    return lock;
  } catch { return null; }
}

/** Takes the lock, or returns the dashboard that holds it. */
export function lockDashboard(home: string): { release: () => void } | { running: DashboardLock } {
  mkdirSync(home, { recursive: true });
  const file = lockPath(home);
  const mine: DashboardLock = { pid: process.pid, bootAt: bootTime(), startedAt: new Date().toISOString() };
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      // 'wx' fails when the file exists, so two dashboards started together cannot both get it.
      writeFileSync(file, JSON.stringify(mine), { flag: 'wx' });
      const beat = setInterval(() => { try { const now = new Date(); utimesSync(file, now, now); } catch { /* the next beat tries again */ } }, BEAT_MS);
      beat.unref();
      return {
        release: () => {
          clearInterval(beat);
          try { if ((JSON.parse(readFileSync(file, 'utf8')) as DashboardLock).pid === process.pid) rmSync(file, { force: true }); } catch { /* already gone */ }
        },
      };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      const running = runningDashboard(home);
      if (running) return { running };
      rmSync(file, { force: true });
    }
  }
  throw new Error(`Could not take ${file}. Delete it if no dashboard is running.`);
}
