import { RemoteError } from './remote-error';
import { forgetKey, keyFor, signatureOf, type KeyStore } from './new-session';

// What a project screen on the phone sends. Pure, so it is tested against the computer's own strict schemas (packages/companion/src/remote-actions.ts).

/** These name a task or an agent, not a project, and the computer refuses a `project` on them. */
const NO_PROJECT = new Set(['queue.cancel', 'queue.start', 'limits.time']);

export const projectParams = (project: string, action: string, params: object = {}): object => (NO_PROJECT.has(action) ? params : { project, ...params });

/** Starts a phase with the added note. A note that was sent leaves the box, so it cannot go out again, unrefined, with the next phase. */
export async function startWithNote(call: () => Promise<unknown>, note: string, clear: () => void): Promise<boolean> {
  const ok = (await call()) !== undefined;
  if (ok && note) clear();
  return ok;
}

/* ---------- Folders. The computer's schemas are strict: nothing extra, nothing missing. ---------- */
export const folderListParams = (root: string, path: string[], page = 0) => ({ root, path, page });
export const folderCreateParams = (root: string, path: string[], name: string) => ({ root, path, name });
export const folderOpenParams = (root: string, path: string[]) => ({ root, path });
/** The model names `session.new` takes. A provider's "provider/model" is one of them. */
export const sessionModelOk = (id: string): boolean => /^\w[\w.:/@+-]{0,99}$/.test(id);

export const ISOLATION_LIMIT = 'This blocks the ordinary ways of reaching outside the folder and is not a sandbox: a determined agent or a script can get round it, and an agent that only asks before acting can read without asking.';

/* ---------- Sending a prompt from the project page ---------- */
type Ask = <T>(action: string, params: object, waitMs?: number) => Promise<T>;
/**
 * `session.new` is the one action that connects an agent which has not been used in the folder yet, and that starts every agent the list offers.
 * A computer that does not have it is sent `run.start`, as before. With no answer the key is kept, so the same words sent again start nothing twice.
 */
export async function sendPrompt(ask: Ask, store: KeyStore, r: { cid: string; project: string; agent: string; model: string; prompt: string }): Promise<{ notice?: string }> {
  const idemKey = keyFor(store, signatureOf({ ...r, policy: 'standard' }));
  try {
    const done = await ask<{ notice?: string }>('session.new', { v: 1, idemKey, project: r.project, agent: r.agent, model: r.model, policy: 'standard', prompt: r.prompt }, 60_000);
    forgetKey(store);
    return done;
  } catch (e) {
    const code = e instanceof RemoteError ? e.code : 'offline';
    if (code === 'offline') throw new RemoteError(code, 'The computer did not answer, so it may or may not have started. Look at Activity. Sending the same words again cannot start it twice.');
    if (code === 'in-doubt') throw e;
    forgetKey(store);
    if (code === 'unknown-action' || code === 'unavailable') return ask('run.start', projectParams(r.project, 'run.start', { prompt: r.prompt, agent: r.agent, model: r.model }));
    throw e;
  }
}

/* ---------- What the computer left out to make an answer fit ---------- */
const SECTION: Record<string, string> = { suggestions: 'suggestions', receipts: 'check results', queue: 'queued tasks', runs: 'runs', approvals: 'approvals', plan: 'the plan' };
export const wasTrimmed = (snapshot: { trimmed?: string[] } | null | undefined, section: string): boolean => !!snapshot?.trimmed?.includes(section);
export const trimmedNote = (snapshot: { trimmed?: string[] }): string => (snapshot.trimmed?.length ? `Too large to send whole. Not shown here: ${snapshot.trimmed.map((k) => SECTION[k] ?? k).join(', ')}. Look at the computer for these.` : '');
export const omittedNote = (list: { omitted?: number } | null | undefined): string => (list?.omitted ? `${list.omitted} ${list.omitted === 1 ? 'project' : 'projects'} not shown: the list is too large to send to a phone.` : '');
/** A computer running an older version does not know the folder actions. */
export const phoneError = (e: unknown): Error => ((e as { code?: string }).code === 'unknown-action' ? new Error('The computer does not know this yet. Update AgentOnTrack on your computer.') : (e as Error));
