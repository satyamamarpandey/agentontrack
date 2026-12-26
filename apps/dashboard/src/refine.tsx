import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { RefineFlow, makeVoiceFlags, type RefineCall, type RefineEngine } from './refine-core';

export type { RefineCall, RefineResult } from './refine-core';

const flags = makeVoiceFlags(typeof sessionStorage === 'undefined' ? null : sessionStorage);
const ENGINE: Record<RefineEngine, string> = { 'claude-code': 'Refined by Claude Code.', codex: 'Refined by Codex.', local: 'Filler words and repeats removed. No model was used.' };

/** `verb` names the buttons of the second press: "Start this" and "Start my words". */
export interface SendAction { verb: string; send: (text: string) => unknown }

/**
 * The refine-then-review step for one prompt box. The caller owns the text and the Start or Send button; it calls `markVoiced` when dictation puts words in the box,
 * `submit(name)` for the first press, and renders `panel` next to the box. `refine` is a parameter: the desktop posts it, the phone sends it through the relay.
 * A `send` that returns false keeps the text and the review.
 */
export function useRefineStep<K extends string>({ text, runtime, refine, actions, draftKey }: { text: string; runtime: string; refine: RefineCall; actions: Record<K, SendAction>; draftKey?: string }) {
  const [flag, setFlag] = useState(() => !!draftKey && flags.get(draftKey));
  const mark = (on: boolean) => { setFlag(on); if (draftKey) flags.set(draftKey, on); };
  const live = useRef({ actions, mark });
  live.current = { actions, mark };
  const [flow] = useState(() => new RefineFlow({ send: (name, t) => live.current.actions[name as K].send(t), onSent: () => live.current.mark(false) }));
  const snap = useSyncExternalStore(flow.subscribe, flow.getSnapshot, flow.getSnapshot);
  const voiced = flag && !!text.trim();
  useEffect(() => { if (flag && !text.trim()) mark(false); flow.textChanged(text); }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => flow.cancel(), [flow]);

  const box = useRef<HTMLTextAreaElement>(null);
  const reviewing = snap.phase === 'review';
  useEffect(() => { if (reviewing) box.current?.focus(); }, [reviewing]);
  const key = (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); void flow.send('refined'); }
    else if (e.key === 'Escape') { e.stopPropagation(); flow.cancel(); }
  };

  const panel = snap.phase === 'refining' ? (
    <div className="refine-box row wrap" role="status" data-testid="refine-busy">
      <span className="grow">Refining your dictated prompt. Nothing has been sent to work on.</span>
      <button type="button" className="btn small" onClick={() => flow.cancel()}>Cancel</button>
    </div>
  ) : snap.phase === 'review' ? (
    <div className="refine-box stack" role="group" aria-label="Review the dictated prompt" data-testid="refine-review">
      <label>Refined prompt (you can edit it)
        <textarea ref={box} rows={4} name="refined-prompt" value={snap.refined} onChange={(e) => flow.edit(e.target.value)} onKeyDown={key} readOnly={snap.sending} />
      </label>
      <p className="muted small" role="status">{[snap.engine ? ENGINE[snap.engine] : '', snap.note ?? ''].filter(Boolean).join(' ')}</p>
      <p className="muted small refine-words"><b>Your words:</b> {snap.original}</p>
      <div className="row wrap end">
        <button type="button" className="btn small" onClick={() => flow.cancel()} disabled={snap.sending}>Back</button>
        <button type="button" className="btn small" onClick={() => void flow.send('original')} disabled={snap.sending} data-testid="refine-send-original">{actions[snap.action as K].verb} my words</button>
        <button type="button" className="btn small primary" onClick={() => void flow.send('refined')} disabled={snap.sending || !snap.refined.trim()} data-testid="refine-send-refined">{actions[snap.action as K].verb} this</button>
      </div>
    </div>
  ) : voiced ? <p className="muted small" data-testid="refine-voiced">Dictated: you will see a refined version before anything is sent to an agent.</p> : null;

  return {
    voiced,
    /** True from the first press until the second one, or Back. Disable Start and Send then. */
    pending: snap.phase !== 'idle',
    markVoiced: () => mark(true),
    /** For text that replaces the whole box, such as an example prompt. */
    clearVoiced: () => mark(false),
    submit: (name: K) => flow.submit({ action: name, text, runtime, voiced, refine }),
    panel,
  };
}
