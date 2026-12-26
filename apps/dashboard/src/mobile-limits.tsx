// The phone's limit reset time, queue and notification switch (docs/product/VOICE_LIMITS_AUTOSTART.md, sections 2 to 4). Everything goes through sealed actions.
import { useEffect, useState, type FormEvent } from 'react';
import { browserPushEnv, disablePush, enablePush, PUSH_TEXT, pushSupport, subscribedTo, type PushManagerLike, type Relay } from './phone-push';
import { agentName, asView, startsByItself, isOpen, parseResetInput, resetLine, shownTasks, type LimitRecord, type QueuedTask } from './usage-limits-core';
import type { Backend } from './mobile-backend';

export type PhoneCall = <T>(action: string, params?: object, ok?: string) => Promise<T | undefined>;

/** The agents a phone can queue a task for. */
export const queueable = (runtime: string): boolean => runtime === 'claude-code' || runtime === 'codex';
export const limitFor = (snapshot: unknown, runtime: string): LimitRecord | null => (queueable(runtime) ? asView(snapshot).limits.find((l) => l.runtime === runtime) ?? null : null);

const STATE_TEXT: Record<QueuedTask['state'], string> = { waiting: 'waiting', ready: 'ready to start', started: 'started', cancelled: 'cancelled', expired: 'expired', failed: 'failed' };

/** Shown under a prompt box only while a limit is on record for the chosen agent. `auto` is what the person wants; it counts only while Auto-start is on. */
export function QueueOffer({ snapshot, runtime, auto, setAuto, disabled, onQueue }: { snapshot: unknown; runtime: string; auto: boolean; setAuto: (on: boolean) => void; disabled: boolean; onQueue: () => void }) {
  const limit = limitFor(snapshot, runtime);
  if (!limit) return null;
  const on = startsByItself(asView(snapshot), runtime);
  return (
    <div className="stack" data-testid="m-queue-offer">
      <p className="m-note">{agentName(runtime)} reached its usage limit. {resetLine(limit, Date.now())} A queued task does not keep the model chosen here.</p>
      {on ? <label className="check"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} name="m-queue-auto" /> Start it by itself, once, at the reset. It uses your usage allowance.</label>
        : <p className="m-note">Auto-start is off on your computer, so a queued task waits until you press Start.</p>}
      <button type="button" className="btn m-btn" disabled={disabled} onClick={onQueue} data-testid="m-queue-add">{on && auto ? 'Start when the limit resets' : 'Queue until the limit resets'}</button>
    </div>
  );
}

function ResetRow({ limit, can, call }: { limit: LimitRecord; can: boolean; call: PhoneCall }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [bad, setBad] = useState(false);
  const open = editing || limit.resetsAt === null;
  const save = (e: FormEvent) => {
    e.preventDefault();
    const resetsAt = parseResetInput(value, Date.now());
    setBad(resetsAt === null);
    if (resetsAt !== null) void call('limits.time', { runtime: limit.runtime, resetsAt }, 'Reset time set.').then((r) => { if (r !== undefined) { setEditing(false); setValue(''); } });
  };
  return (
    <li className="lim-item" data-testid="m-limit">
      <span><b>{agentName(limit.runtime)}</b> <span className="m-note">{resetLine(limit, Date.now())}{limit.source === 'person' ? ' Time set by you.' : ''}</span></span>
      {open ? (
        <form className="stack" onSubmit={save}>
          <label>Reset time (this phone&apos;s local time)<input type="datetime-local" value={value} onChange={(e) => setValue(e.target.value)} name={`m-reset-${limit.runtime}`} required /></label>
          {bad ? <p className="alert bad" role="alert">Give a time that is ahead and no more than 8 days from now.</p> : null}
          <div className="row wrap"><button type="submit" className="btn m-btn" disabled={!can}>Set time</button>{editing ? <button type="button" className="btn m-btn" onClick={() => setEditing(false)}>Cancel</button> : null}</div>
        </form>
      ) : <div className="row wrap"><button type="button" className="btn small" onClick={() => setEditing(true)}>Change time</button></div>}
    </li>
  );
}

/** Limits on record and this project's queued tasks. Nothing is shown when there are none, or for a computer too old to send them. */
export function PhoneLimits({ snapshot, can, call }: { snapshot: unknown; can: boolean; call: PhoneCall }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 15_000); return () => clearInterval(t); }, []);
  const view = asView(snapshot);
  const tasks = shownTasks(view.queue);
  if (!view.limits.length && !tasks.length) return null;
  return (
    <section className="m-card stack" data-testid="m-limits">
      <h2>Usage limits and queue</h2>
      {view.limits.length ? <ul className="lim-list">{view.limits.map((l) => <ResetRow key={l.runtime} limit={l} can={can} call={call} />)}</ul> : null}
      {tasks.length ? <ul className="lim-list" aria-label="Queued tasks">{tasks.map((t) => (
        <li key={t.id} className="lim-item" data-testid="m-queue-item" data-state={t.state}>
          <div className="row wrap"><span className="grow"><b>{agentName(t.runtime)}</b>{isOpen(t) ? <span className="m-note"> {t.autoStart ? 'starts by itself' : 'starts when you press Start'}</span> : null}</span><span className="badge">{STATE_TEXT[t.state]}</span></div>
          {t.prompt ? <p className="small lim-prompt">{t.prompt}</p> : null}
          {t.note ? <p className="m-note">{t.note}</p> : null}
          {isOpen(t) ? <div className="row wrap end">
            <button type="button" className="btn m-btn" disabled={!can} onClick={() => void call('queue.cancel', { id: t.id }, 'Cancelled.')} data-testid="m-queue-cancel">Cancel</button>
            <button type="button" className="btn m-btn" disabled={!can} onClick={() => void call('queue.start', { id: t.id }, 'Sent to your computer. The list shows what became of it.')} data-testid="m-queue-start">Start now</button>
          </div> : null}
        </li>
      ))}</ul> : null}
      <p className="m-note">The computer must be on and awake with AgentOnTrack running.</p>
    </section>
  );
}

/** "Notify me when a limit resets", for one computer. */
export function NotifyCard({ be, cid, online }: { be: Backend; cid: string; online: boolean }) {
  const [support] = useState(() => pushSupport(browserPushEnv()));
  const [ready, setReady] = useState<{ manager: PushManagerLike; publicKey: string } | null>(null);
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [old, setOld] = useState(false); // a computer from before notifications: nothing is offered
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const relay: Relay = <T,>(action: string, params: object = {}) => be.call<T>(cid, action, params, 30_000);

  // Before any tap: the registration and the computer's key, so the tap can go straight to the permission question. Nothing is asked of the person here.
  useEffect(() => {
    if (support !== 'ok' || !online) return;
    let live = true;
    void (async () => {
      const reg = await navigator.serviceWorker.ready;
      const { publicKey } = await be.call<{ publicKey: string }>(cid, 'push.config', {}, 30_000);
      const manager = reg.pushManager as unknown as PushManagerLike;
      const has = Notification.permission === 'granted' && await subscribedTo(manager, publicKey);
      if (live) { setReady({ manager, publicKey }); setOn(has); }
    })().catch((e: Error & { code?: string }) => { if (!live) return; if (e.code === 'unknown-action') setOld(true); else setMsg({ text: e.message, ok: false }); });
    return () => { live = false; };
  }, [be, cid, online, support]);

  const act = (fn: () => Promise<string>) => {
    setBusy(true); setMsg(null);
    void fn().then((text) => setMsg({ text, ok: true })).catch((e: Error) => setMsg({ text: e.message, ok: false })).finally(() => setBusy(false));
  };
  const enable = () => act(async () => {
    await enablePush({ ask: () => Notification.requestPermission(), manager: ready!.manager, publicKey: ready!.publicKey, relay });
    setOn(true); return 'Notifications are on for this computer.';
  });
  const disable = () => act(async () => { try { await disablePush(ready!.manager, relay); } finally { setOn(false); } return 'Notifications are off.'; });
  const test = () => act(async () => {
    const r = await relay<{ ok: boolean; status?: number; error?: string }>('push.test');
    if (r.ok) return 'Sent. It should arrive shortly.';
    if (r.error === 'not subscribed' || r.status === 404 || r.status === 410) { setOn(false); throw new Error('The computer no longer has this phone for notifications. Turn them on again.'); }
    throw new Error(`The test was not delivered: ${r.error ?? `the push service answered ${r.status}`}.`);
  });

  if (old) return null;
  return (
    <section className="m-card stack" data-testid="m-notify">
      <h2>Notify me when a limit resets</h2>
      {support !== 'ok' ? <p className="m-note" data-testid="m-notify-unavailable">{PUSH_TEXT[support]}</p> : <>
        <p className="m-note">Your computer sends it, so it must be on with AgentOnTrack running. It names the agent only. A phone gets these from one computer at a time: turning them on here replaces another computer&apos;s.</p>
        {on ? <div className="row wrap">
          <button type="button" className="btn m-btn" disabled={busy || !online} onClick={test} data-testid="m-notify-test">Send a test</button>
          <button type="button" className="btn m-btn" disabled={busy} onClick={disable} data-testid="m-notify-off">Turn off</button>
        </div> : <button type="button" className="btn primary m-btn" disabled={busy || !ready || !online} onClick={enable} data-testid="m-notify-on">Notify me</button>}
      </>}
      {msg ? <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'm-note' : 'alert bad'}>{msg.text}</p> : null}
    </section>
  );
}
