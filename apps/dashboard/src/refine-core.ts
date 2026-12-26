// The refine-then-review step for dictated prompts (docs/product/VOICE_LIMITS_AUTOSTART.md, section 1). Pure logic with the refine call and the send handed in,
// so the desktop (HTTP) and the phone (sealed action) share it and it is testable in node. A dictated prompt is never sent before the second press.

export type RefineEngine = 'claude-code' | 'codex' | 'local';
export interface RefineResult { text: string; engine: RefineEngine; note?: string }
export type RefineCall = (text: string, runtime: string) => Promise<RefineResult>;
/** The companion refuses longer text. */
export const REFINE_MAX = 4000;

export type RefineSnapshot =
  | { phase: 'idle' }
  | { phase: 'refining'; action: string; original: string }
  | { phase: 'review'; action: string; original: string; refined: string; engine: RefineEngine | null; note?: string; sending: boolean };

export interface RefineFlowOptions {
  /** Looked up at the moment of use, so it sends with what is chosen now. `false` means it was not sent and the text stays. */
  send: (action: string, text: string) => unknown;
  /** A dictated prompt has been sent: the box is no longer "voiced". */
  onSent?: () => void;
}

export class RefineFlow {
  private snap: RefineSnapshot = { phase: 'idle' };
  private seq = 0;
  private subs = new Set<() => void>();
  constructor(private readonly opts: RefineFlowOptions) {}

  getSnapshot = (): RefineSnapshot => this.snap;
  subscribe = (fn: () => void): (() => void) => { this.subs.add(fn); return () => { this.subs.delete(fn); }; };
  private set(next: RefineSnapshot) { this.snap = next; for (const f of this.subs) f(); }

  /** The first press. Typed text goes straight out; dictated text is refined and shown. */
  async submit(i: { action: string; text: string; runtime: string; voiced: boolean; refine: RefineCall }): Promise<void> {
    if (this.snap.phase !== 'idle' || !i.text.trim()) return;
    if (!i.voiced) { await this.opts.send(i.action, i.text); return; }
    const { action, text: original } = i;
    const mine = ++this.seq;
    this.set({ phase: 'refining', action, original });
    const review = { phase: 'review' as const, action, original, sending: false };
    if (original.length > REFINE_MAX) { this.set({ ...review, refined: original, engine: null, note: `Not refined: it is over ${REFINE_MAX} characters.` }); return; }
    try {
      const r = await i.refine(original, i.runtime);
      if (mine === this.seq) this.set({ ...review, refined: r.text, engine: r.engine, ...(r.note ? { note: r.note } : {}) });
    } catch (e) {
      if (mine === this.seq) this.set({ ...review, refined: original, engine: null, note: `Not refined: ${e instanceof Error ? e.message : 'the request failed'}` });
    }
  }

  edit(refined: string): void { if (this.snap.phase === 'review' && !this.snap.sending) this.set({ ...this.snap, refined }); }

  /** The second press. */
  async send(which: 'refined' | 'original'): Promise<void> {
    const s = this.snap;
    if (s.phase !== 'review' || s.sending) return;
    const text = which === 'refined' ? s.refined : s.original;
    if (!text.trim()) return;
    const mine = ++this.seq;
    this.set({ ...s, sending: true });
    let ok = false;
    try { ok = (await this.opts.send(s.action, text)) !== false; } catch { ok = false; }
    if (ok) this.opts.onSent?.();
    if (mine !== this.seq) return;
    this.set(ok ? { phase: 'idle' } : { ...s, sending: false });
  }

  /** The box changed under a review or a refine in flight: what was refined is no longer what is there. */
  textChanged(text: string): void {
    const s = this.snap;
    if (s.phase !== 'idle' && text !== s.original && !(s.phase === 'review' && s.sending)) this.cancel();
  }

  cancel(): void { this.seq++; if (this.snap.phase !== 'idle') this.set({ phase: 'idle' }); }
}

/** Which boxes hold dictated text. Kept beside the drafts (same tab storage), so switching sessions or reloading cannot turn dictated text into typed text. */
export function makeVoiceFlags(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null) {
  const mem = new Set<string>();
  const k = (key: string) => `aot.voiced.${key}`;
  return {
    get(key: string): boolean { try { return mem.has(key) || storage?.getItem(k(key)) === '1'; } catch { return mem.has(key); } },
    set(key: string, on: boolean): void {
      if (on) mem.add(key); else mem.delete(key);
      try { if (on) storage?.setItem(k(key), '1'); else storage?.removeItem(k(key)); } catch { /* storage blocked: held in memory */ }
    },
  };
}
