// Pieces every phone screen uses: the frame, the freshness line, presence, and the state of one request.
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Icon, Logo } from './icons';
import { RemoteError } from './remote-error';
import type { Backend, Snapshot } from './mobile-backend';

const STALE_AFTER_MS = 3 * 60_000;
export const ago = (iso: string | number | null | undefined) => {
  if (!iso) return 'never';
  const ms = Date.now() - (typeof iso === 'number' ? iso : Date.parse(iso));
  const m = Math.round(ms / 60_000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};

/** Runs one request, and keeps what the person needs to see: that it is working, what happened, and why a refusal was a refusal. */
export function useAction(): { busy: boolean; msg: string; ok: boolean; run: <T>(fn: () => Promise<T>, success?: string) => Promise<T | undefined>; clear: () => void } {
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState(''); const [ok, setOk] = useState(true);
  const clear = useCallback(() => setMsg(''), []);
  const run = useCallback(async <T,>(fn: () => Promise<T>, success = 'Done.') => {
    setBusy(true); setMsg('');
    try { const r = await fn(); setOk(true); setMsg(success); return r; } catch (e) { setOk(false); setMsg(e instanceof RemoteError ? e.message : (e as Error).message); return undefined; } finally { setBusy(false); }
  }, []);
  return { busy, msg, ok, run, clear };
}

export const ActionResult = ({ a }: { a: { msg: string; ok: boolean } }) => (a.msg ? <p role={a.ok ? 'status' : 'alert'} className={a.ok ? 'm-note' : 'alert bad'} data-testid="m-result">{a.msg}</p> : null);

export function Shell({ title, back, children, tabs }: { title: string; back?: () => void; children: ReactNode; tabs?: ReactNode }) {
  return (
    <div className="m-app">
      <header className="m-top">
        {back ? <button className="m-icon" onClick={back} aria-label="Back"><Icon name="chevron" size={22} /></button> : <Logo />}
        <h1>{title}</h1>
      </header>
      <main className="m-main" id="main" tabIndex={-1}>{children}</main>
      {tabs}
    </div>
  );
}

/** Whether this phone itself has a network. Offline, nothing can be sent, and what is shown is only what was last received. */
export function useOnline(): boolean {
  const [on, setOn] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  useEffect(() => { const up = () => setOn(true); const down = () => setOn(false); addEventListener('online', up); addEventListener('offline', down); return () => { removeEventListener('online', up); removeEventListener('offline', down); }; }, []);
  return on;
}

export function usePresence(be: Backend, cid: string) {
  const [last, setLast] = useState<number | null | undefined>(undefined);
  useEffect(() => be.watchPresence(cid, setLast), [be, cid]);
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 15_000); return () => clearInterval(t); }, []);
  const online = typeof last === 'number' && Date.now() - last < STALE_AFTER_MS;
  return { last, online };
}

export function Freshness({ online, last, snap }: { online: boolean; last: number | null | undefined; snap: Snapshot | null }) {
  const phoneOnline = useOnline();
  if (!phoneOnline) return <p className="m-fresh off" role="status" data-testid="m-fresh">This phone is offline. What you see is what was last received{snap?.generatedAt ? ` (${ago(snap.generatedAt)})` : ''}, nothing is live, and controls are off until it is back.</p>;
  return (
    <p className={`m-fresh ${online ? 'on' : 'off'}`} role="status" data-testid="m-fresh">
      {online ? 'Live.' : 'Your computer is not reachable.'} {snap?.generatedAt ? `Updated ${ago(snap.generatedAt)}.` : ''} {!online ? `${last ? `Last seen ${ago(last)}. ` : ''}Controls are off until it is back, and nothing here is live.` : ''}
    </p>
  );
}
