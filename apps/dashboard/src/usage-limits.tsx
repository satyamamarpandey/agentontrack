import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, get, isDemo, post } from './api';
import { useHuman } from './human';
import { agentName, asView, isOpen, parseResetInput, resetLine, shownTasks, startsByItself, type LimitRecord, type LimitsView, type QueuedTask } from './usage-limits-core';

const CHANGED = 'aot-limits-changed';
const changed = () => window.dispatchEvent(new Event(CHANGED));

/** Null while loading, and for a companion too old to have limits (404): then nothing about limits is shown. */
export function useUsageLimits(tick = 0) {
  const [view, setView] = useState<LimitsView | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let gone = false;
    const load = () => get('/api/limits').then((v) => { if (!gone) { setView(asView(v)); setError(''); } })
      .catch((e: Error) => { if (gone) return; if (e instanceof ApiError && e.status === 404) setView(null); else setError(e.message); });
    void load();
    const timer = setInterval(load, 10_000);
    window.addEventListener(CHANGED, load);
    return () => { gone = true; clearInterval(timer); window.removeEventListener(CHANGED, load); };
  }, [tick]);
  return { view, error };
}

/** Queues the typed task. Throws with the companion's reason when it refuses. */
export async function queueTask(projectId: string, task: { runtime: string; prompt: string; policy: 'standard' | 'read-only'; sessionId?: string; autoStart: boolean }): Promise<void> {
  await post(`/api/queue?project=${encodeURIComponent(projectId)}`, task);
  changed();
}

export const queueVerb = (autoStart: boolean) => (autoStart ? 'Start when the limit resets' : 'Queue until the limit resets');

/** Shown in a prompt form only while a limit is on record for the chosen agent. */
export function QueueControl({ view, runtime, disabled, onQueue }: { view: LimitsView | null; runtime: string; disabled: boolean; onQueue: () => void }) {
  const limit = view?.limits.find((l) => l.runtime === runtime);
  if (!view || !limit) return null;
  return (
    <div className="lim-offer row wrap" data-testid="queue-offer">
      <span className="grow small muted">{agentName(runtime)} reached its usage limit. {resetLine(limit, Date.now())} {startsByItself(view, runtime) ? 'The task starts once, by itself, at the reset.' : view.autoStart ? 'Only Claude Code and Codex start by themselves, so this task waits for you to press Start.' : 'Auto-start is off, so the task waits for you to press Start.'} A queued task does not keep the model, time limit or budget chosen here.</span>
      <button type="button" className="btn small" disabled={disabled} onClick={onQueue} data-testid="queue-add">{queueVerb(startsByItself(view, runtime))}</button>
    </div>
  );
}

function ResetRow({ limit, now, onError }: { limit: LimitRecord; now: number; onError: (m: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const open = editing || limit.resetsAt === null;
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const resetsAt = parseResetInput(value, Date.now());
    if (resetsAt === null) { onError('Give a time that is ahead and no more than 8 days from now.'); return; }
    onError('');
    try { await post(`/api/limits/${limit.runtime}/time`, { resetsAt }); setEditing(false); setValue(''); changed(); } catch (err) { onError((err as Error).message); }
  };
  return (
    <li className="lim-item">
      <div className="row wrap">
        <span className="grow"><b>{agentName(limit.runtime)}</b> <span className="small">{resetLine(limit, now)}{limit.source === 'person' ? ' Time set by you.' : ''}</span></span>
        {open ? null : <button type="button" className="btn small" onClick={() => setEditing(true)} aria-label={`Change the reset time for ${agentName(limit.runtime)}`}>Change time</button>}
      </div>
      {open ? (
        <form className="row wrap lim-time" onSubmit={save}>
          <label className="small">Reset time (your local time)<input type="datetime-local" value={value} onChange={(e) => setValue(e.target.value)} name={`reset-${limit.runtime}`} required /></label>
          <button type="submit" className="btn small end-self" disabled={isDemo()}>Set time</button>
          {editing ? <button type="button" className="btn small end-self" onClick={() => setEditing(false)}>Cancel</button> : null}
        </form>
      ) : null}
    </li>
  );
}

const STATE_TEXT: Record<QueuedTask['state'], string> = { waiting: 'waiting', ready: 'ready to start', started: 'started', cancelled: 'cancelled', expired: 'expired', failed: 'failed' };
const TONE: Record<QueuedTask['state'], string> = { waiting: '', ready: 'warn', started: 'good', cancelled: 'muted', expired: 'warn', failed: 'bad' };

const WARNING = (
  <p className="small">With Auto-start on, a Claude Code or Codex task you queued can start by itself, once, when the usage limit of its agent resets, with nobody at the computer. It uses your sign-in and your usage allowance. Neither Anthropic nor OpenAI has confirmed that this is allowed on a subscription login. The computer must be on and awake with AgentOnTrack running.</p>
);

/** Limits on record, the queue and the Auto-start switch. Closed by default while there is nothing to show. */
export function LimitsCard({ view, error }: { view: LimitsView | null; error: string }) {
  const [now, setNow] = useState(Date.now);
  const [toggled, setToggled] = useState<boolean | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState('');
  const human = useHuman(changed);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(t); }, []);
  if (!view) return error ? <p className="muted small" role="status">Usage limits could not be read: {error}</p> : null;

  const tasks = shownTasks(view.queue);
  const waiting = view.queue.filter(isOpen).length;
  const open = toggled ?? (view.limits.length > 0 || waiting > 0);
  const act = async (id: string, what: 'start' | 'cancel') => {
    setBusy(id); setMsg('');
    try { await post(`/api/queue/${id}/${what}`); } catch (e) { setMsg((e as Error).message); } finally { setBusy(''); changed(); }
  };
  const setAuto = async (enabled: boolean) => {
    setMsg('');
    if (enabled) { human.ask({ title: 'Turn on Auto-start', detail: WARNING, path: '/api/limits/autostart', body: { enabled: true } }); return; }
    try { await post('/api/limits/autostart', { enabled: false }); changed(); } catch (e) { setMsg((e as Error).message); }
  };
  return (
    <section className="lim-card card" aria-label="Usage limits and queued tasks" data-testid="limits-card">
      <button type="button" className="lim-head" aria-expanded={open} onClick={() => setToggled(!open)}>
        <span aria-hidden="true">{open ? '▾' : '▸'}</span>
        <b className="grow">Usage limits and queue</b>
        <span className="muted small">{view.limits.length ? `${view.limits.length} limited` : 'no limit on record'} · {waiting} queued · Auto-start {view.autoStart ? 'on' : 'off'}</span>
      </button>
      {open ? (
        <div className="stack lim-body">
          {msg || error ? <div className="alert bad" role="alert">{msg || error}</div> : null}
          {view.queueError ? <div className="alert bad" role="alert">{view.queueError}</div> : null}
          {view.limits.length ? <ul className="lim-list">{view.limits.map((l) => <ResetRow key={l.runtime} limit={l} now={now} onError={setMsg} />)}</ul>
            : <p className="muted small">A limit appears here after a run hits one.</p>}
          {tasks.length ? <ul className="lim-list" aria-label="Queued tasks">{tasks.map((t) => {
            const what = `${agentName(t.runtime)} task in ${t.projectName ?? 'an unknown project'}`;
            return (
              <li key={t.id} className="lim-item" data-testid="queue-item" data-state={t.state}>
                <div className="row wrap">
                  <span className="grow"><b>{agentName(t.runtime)}</b> <span className="muted small">{t.projectName ?? 'unknown project'}{isOpen(t) ? (t.autoStart ? ' · starts by itself' : ' · starts when you press Start') : ''}{t.source === 'phone' ? ' · from phone' : ''}</span></span>
                  <span className={`badge ${TONE[t.state]}`}>{STATE_TEXT[t.state]}</span>
                </div>
                {t.prompt ? <p className="small lim-prompt">{t.prompt}</p> : null}
                {t.note ? <p className="muted small">{t.note}</p> : null}
                {isOpen(t) ? <div className="row wrap end">
                  <button type="button" className="btn small" disabled={!!busy || isDemo()} onClick={() => void act(t.id, 'cancel')} aria-label={`Cancel the ${what}`}>Cancel</button>
                  <button type="button" className="btn small" disabled={!!busy || isDemo()} onClick={() => void act(t.id, 'start')} aria-label={`Start now the ${what}`}>Start now</button>
                </div> : null}
              </li>
            );
          })}</ul> : null}
          <label className="check small"><input type="checkbox" role="switch" checked={view.autoStart} disabled={isDemo()} onChange={(e) => void setAuto(e.target.checked)} name="auto-start" aria-describedby="lim-auto-note" /> Auto-start</label>
          <p id="lim-auto-note" className="muted small">{view.autoStart ? 'On: a queued Claude Code or Codex task can start once, by itself, at the reset, with nobody there. It uses your usage allowance.' : 'Off: queued tasks wait for you. Turning it on asks you to confirm.'}</p>
        </div>
      ) : null}
      {human.dialog}
    </section>
  );
}
