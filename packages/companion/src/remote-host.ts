import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { agentontrackHome } from '@agentontrack/core';
import { createIdentity, exportIdentity, fingerprint, importIdentity, MAX_PLAINTEXT_BYTES, newId, open, OpenError, pairKey, seal, type Envelope, type Identity, type PublicIdentity, type StoredIdentity } from '@agentontrack/remote';

/**
 * The desktop side of the phone link. It decides, from its own memory and not from anything Firestore says, whether a request may run:
 * the sender must be a device the person approved on this computer, the counter must be higher than the last, the request must be
 * unexpired and new, and only then is the action handed to the executor, which checks it against the current goal, plan and approvals.
 */
export type Level = 'view' | 'control';

/** The only things a phone can ask for. Anything else is refused by name, before any code looks at its parameters. */
export const READ_ACTIONS = ['ping', 'projects.list', 'project.snapshot', 'files.list', 'file.read', 'diff.read', 'handoffs.list', 'models.list', 'agents.list', 'session.get', 'session.status', 'sessions.running', 'folders.roots', 'folders.list', /* notifications: about the asking phone only */ 'push.config', 'push.subscribe', 'push.unsubscribe', 'push.test'] as const;
export const CONTROL_ACTIONS = ['run.start', 'run.stop', 'plan.state', 'plan.continue', 'plan.loop', 'plan.verify', 'handoff.create', 'handoff.accept', 'approval.decide', 'session.new', 'prompt.refine', 'queue.add', 'queue.cancel', 'queue.start', 'limits.time', 'folders.create', 'folders.open', 'goal.set'] as const;

export interface TrustedDevice {
  did: string; name: string; pub: PublicIdentity; fingerprint: string;
  level: Level; trustedAt: string; lastCtr: number; revokedAt?: string;
}
interface Cached { did: string; rid: string; response: Envelope; exp: number }
export interface RemoteFile {
  computerId: string; name: string;
  identity: StoredIdentity;
  /** Which account the link belongs to, and the Firebase project, once the person has set it up on this computer. */
  link?: { uid: string; firebase: { apiKey: string; projectId: string; authDomain?: string; appId?: string }; computer: { email: string; password: string }; linkedAt: string };
  devices: TrustedDevice[];
  /** Requests answered recently, so a repeated one gets the same answer and runs nothing twice. */
  cache: Cached[];
  /** Ids seen at all, with when they stop mattering, so an old request cannot be played again once its answer has aged out. */
  seen: Record<string, number>;
  /** Most it will let a phone spend on one run, in USD. A person changes it on the desktop. */
  maxUsdPerRun: number;
  /** The project a phone may start sessions in by asking for "default". Chosen on the desktop only; the phone never names a path. realRoot is the folder's real path when it was chosen, checked again at every start. */
  defaultProject?: { projectId: string; realRoot: string; setAt: string } | null;
}

export const remotePath = () => join(agentontrackHome(), 'remote.json');
const MAX_DEVICES = 5;
const CACHE_KEEP = 200;

export function loadRemote(path = remotePath()): RemoteFile | null {
  try { return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) as RemoteFile : null; } catch { return null; }
}
export function saveRemote(f: RemoteFile, path = remotePath()): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  // The file holds this computer's private keys and the link's password, so only its owner may read it.
  writeFileSync(tmp, JSON.stringify(f, null, 1), { mode: 0o600 });
  try { chmodSync(tmp, 0o600); } catch { /* not supported on this file system */ }
  renameSync(tmp, path);
}

/**
 * Ends trust on the stored state itself: one phone, or every phone when no id is given. Used when the link service is not running (revoking
 * must never depend on being online) and when unlinking. Returns how many phones lost trust.
 */
export function revokeInFile(f: RemoteFile, did?: string, now = Date.now()): number {
  let n = 0;
  for (const d of f.devices) if (!d.revokedAt && (did === undefined || d.did === did)) { d.revokedAt = new Date(now).toISOString(); n++; }
  return n;
}
/** Unlinking: every phone loses trust and the link is removed. Always applied to the state as it is on disk now, never to an older copy. */
export function unlinkFile(f: RemoteFile, now = Date.now()): RemoteFile {
  revokeInFile(f, undefined, now);
  delete f.link;
  return f;
}

export async function newRemoteFile(name: string): Promise<RemoteFile> {
  const id = await createIdentity(true);
  return { computerId: newId(9).replace(/[^A-Za-z0-9]/g, 'x'), name, identity: await exportIdentity(id), devices: [], cache: [], seen: {}, maxUsdPerRun: 1 };
}

/** Changes nothing and can take a minute (a model call), so the same phone's later requests, a stop above all, do not wait behind it. */
const NOT_BLOCKING: ReadonlySet<string> = new Set(['prompt.refine']);
type Handled = { answer: Envelope | null } | { later: Promise<Envelope | null> };

export interface HostContext { did: string; device: TrustedDevice }
export type Executor = (action: string, params: unknown, ctx: HostContext) => Promise<unknown>;
export type Failure = { ok: false; code: string; message: string };
export type Outcome = { ok: true; result: unknown } | Failure;

/** Most genuine requests per phone per minute: looking is cheap, controlling is not. */
export const RATE_READ = 60;
export const RATE_CONTROL = 12;

export class RemoteHost {
  private identity!: Identity;
  private keys = new Map<string, CryptoKey>();
  /** One request at a time per device, so two requests with the same counter cannot both pass the check. */
  private gate = new Map<string, Promise<unknown>>();
  /** When each approved phone's recent genuine requests happened, so a stuck or stolen phone cannot flood this computer or the free Firebase allowance. */
  private hits = new Map<string, number[]>();
  /** Admitted and not yet answered (NOT_BLOCKING only): a second delivery waits for the same answer. */
  private running = new Map<string, Promise<Envelope | null>>();

  constructor(private file: RemoteFile, private run: Executor, private persist: (f: RemoteFile) => void = (f) => saveRemote(f), private now: () => number = Date.now) {}

  async init(): Promise<this> { this.identity = await importIdentity(this.file.identity); return this; }
  get state(): RemoteFile { return this.file; }
  get pub(): PublicIdentity { return this.identity.pub; }
  fingerprint(): Promise<string> { return fingerprint(this.identity.pub); }
  private uid(): string { if (!this.file.link) throw new Error('This computer is not linked to an account yet'); return this.file.link.uid; }
  private save() { this.persist(this.file); }

  /** Adds a phone the person has just approved on this computer. Nothing else can add one. */
  async trust(did: string, name: string, pub: PublicIdentity, level: Level): Promise<TrustedDevice> {
    if (this.file.devices.filter((d) => !d.revokedAt).length >= MAX_DEVICES && !this.file.devices.some((d) => d.did === did && !d.revokedAt)) throw new Error(`At most ${MAX_DEVICES} phones can be trusted at once. Revoke one first.`);
    const fp = await fingerprint(pub);
    const rest = this.file.devices.filter((d) => d.did !== did);
    const device: TrustedDevice = { did, name: name.slice(0, 60), pub, fingerprint: fp, level, trustedAt: new Date(this.now()).toISOString(), lastCtr: 0 };
    this.file.devices = [...rest, device];
    this.keys.delete(did);
    this.save();
    return device;
  }

  /** Takes effect at once, here. Nothing in Firestore can undo it. */
  revoke(did: string): boolean {
    const d = this.file.devices.find((x) => x.did === did && !x.revokedAt);
    if (!d) return false;
    d.revokedAt = new Date(this.now()).toISOString();
    this.file.cache = this.file.cache.filter((c) => c.did !== did);
    this.keys.delete(did);
    this.save();
    return true;
  }

  setLevel(did: string, level: Level): boolean {
    const d = this.file.devices.find((x) => x.did === did && !x.revokedAt);
    if (!d) return false;
    d.level = level; this.save();
    return true;
  }

  async keyFor(device: TrustedDevice): Promise<CryptoKey> {
    let k = this.keys.get(device.did);
    if (!k) { k = await pairKey(this.identity, device.pub.agree, { uid: this.uid(), cid: this.file.computerId, did: device.did }); this.keys.set(device.did, k); }
    return k;
  }

  /** What a phone is given back: signed by this computer, readable only by that phone. */
  async reply(device: TrustedDevice, rid: string, kind: string, body: unknown, lifetimeMs = 5 * 60_000): Promise<Envelope> {
    const t = this.now();
    return seal(body, { v: 1, uid: this.uid(), cid: this.file.computerId, did: device.did, rid, kind, ctr: 0, iat: t, exp: t + lifetimeMs }, await this.keyFor(device), this.identity.signing.privateKey);
  }

  /** Takes one request from the channel and returns the sealed answer, or null for something that is not worth answering. */
  handle(env: Envelope): Promise<Envelope | null> {
    const lane = this.gate.get(env.did) ?? Promise.resolve();
    const next = lane.then(() => this.process(env), () => this.process(env));
    this.gate.set(env.did, next.catch(() => undefined));
    return next.then((h) => ('later' in h ? h.later : h.answer));
  }

  private fail(device: TrustedDevice, rid: string, code: string, message: string): Promise<Envelope> {
    return this.reply(device, rid, 'response', { ok: false, code, message } satisfies Failure);
  }

  /** Who sent it, whether it is new, and how fast: always one at a time per phone. The action itself is waited for too, unless it is NOT_BLOCKING. */
  private async process(env: Envelope): Promise<Handled> {
    const device = this.file.devices.find((d) => d.did === env.did);
    // A device that was never approved, or was revoked, gets no answer at all: nothing it sends is acted on or even confirmed received.
    if (!device || device.revokedAt) return { answer: null };
    const t = this.now();
    this.prune(t);
    const cached = this.file.cache.find((c) => c.did === device.did && c.rid === env.rid);
    let plain: { action?: unknown; params?: unknown };
    try {
      plain = await open(env, { uid: this.uid(), cid: this.file.computerId, did: device.did }, await this.keyFor(device), device.pub.sign, t);
    } catch (e) {
      const reason = e instanceof OpenError ? e.reason : 'malformed';
      // A bad signature gets nothing back, as it may not be from the device. A real device with a stale clock or an old message is told why.
      if (reason === 'bad-signature' || reason === 'wrong-recipient' || reason === 'malformed') return { answer: null };
      return { answer: await this.fail(device, env.rid, reason, reason === 'expired' ? 'This request expired before the computer saw it, so it was not run.' : 'This request could not be accepted.') };
    }
    // The same request again: the same answer, and nothing is run twice.
    if (cached) return { answer: cached.response };
    const key = `${device.did}:${env.rid}`;
    const pending = this.running.get(key);
    if (pending) return { later: pending };
    if (this.file.seen[key]) return { answer: await this.fail(device, env.rid, 'replayed', 'This request was already handled, and its answer has aged out.') };
    if (env.ctr <= device.lastCtr) return { answer: await this.fail(device, env.rid, 'replayed', 'This request is older than one already handled, so it was not run.') };
    device.lastCtr = env.ctr;
    this.file.seen[key] = env.exp + 60_000;

    let out: Outcome | null = null;
    const isRead = (READ_ACTIONS as readonly string[]).includes(String(plain.action));
    const isControl = (CONTROL_ACTIONS as readonly string[]).includes(String(plain.action));
    const bucket = `${device.did}:${(CONTROL_ACTIONS as readonly string[]).includes(String(plain.action)) ? 'control' : 'read'}`;
    const recent = (this.hits.get(bucket) ?? []).filter((x) => t - x < 60_000);
    const limited = recent.length >= (bucket.endsWith(':control') ? RATE_CONTROL : RATE_READ);
    if (!limited) { recent.push(t); }
    this.hits.set(bucket, recent);
    if (limited) out = { ok: false, code: 'rate-limited', message: 'This phone is sending requests too fast. Nothing was run. Wait a minute and try again.' };
    else if (typeof plain.action !== 'string' || plain.action.length > 60) out = { ok: false, code: 'malformed', message: 'The request names no action.' };
    else if (!isRead && !isControl) out = { ok: false, code: 'unknown-action', message: 'A phone cannot ask for that.' };
    else if (isControl && device.level !== 'control') out = { ok: false, code: 'view-only', message: 'This phone can only look. On your computer, open Settings, Phone access, and press "Let it control" next to this phone.' };
    if (out) return { answer: await this.answer(device, env, out) };
    const action = plain.action as string;
    if (!NOT_BLOCKING.has(action)) return { answer: await this.answer(device, env, await this.perform(device, action, plain.params)) };
    this.save(); // the counter and the id are on disk before the wait, as nothing else may save them in time
    const later = this.perform(device, action, plain.params).then((result) => (this.file.devices.includes(device) && !device.revokedAt ? this.answer(device, env, result) : null));
    this.running.set(key, later);
    const done = () => { this.running.delete(key); };
    void later.then(done, done);
    return { later };
  }

  private async perform(device: TrustedDevice, action: string, params: unknown): Promise<Outcome> {
    try { return { ok: true, result: await this.run(action, params, { did: device.did, device }) }; }
    catch (e) { const err = e as { code?: string; message?: string }; return { ok: false, code: typeof err.code === 'string' ? err.code.slice(0, 40) : 'refused', message: phoneSafeMessage(err.message) }; }
  }

  private async answer(device: TrustedDevice, env: Envelope, out: Outcome): Promise<Envelope> {
    // Too large to seal would mean no answer at all: it is trimmed, or else refused with the reason.
    let body: Outcome = out;
    if (out.ok && !fitsPhone(out)) {
      const trimmed: Outcome = { ok: true, result: fitForPhone(out.result) };
      body = fitsPhone(trimmed) ? trimmed : { ok: false, code: 'too-large', message: 'The answer is too large to send to a phone. Look at it on the computer.' };
    }
    const response = await this.reply(device, env.rid, 'response', body);
    this.file.cache.push({ did: device.did, rid: env.rid, response, exp: env.exp + 60_000 });
    if (this.file.cache.length > CACHE_KEEP) this.file.cache.splice(0, this.file.cache.length - CACHE_KEEP);
    this.save();
    return response;
  }

  private prune(t: number) {
    for (const [k, until] of Object.entries(this.file.seen)) if (until < t) delete this.file.seen[k];
    this.file.cache = this.file.cache.filter((c) => c.exp >= t);
  }
}

/**
 * What a phone is told when the computer refuses or fails. The text is bounded and any file path is replaced, because a folder name on this computer is not for a phone to learn
 * (the project list never gives one), and an internal error can carry one (a missing folder, a failed read). Refusals the executor writes by hand contain no path.
 */
export function phoneSafeMessage(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return 'The computer refused this request.';
  // Greedy to the end of the line or the next quote: a folder name can contain spaces, so over-removing text after a path is the safe side.
  const noPaths = raw
    .replace(/(?<![\w])[A-Za-z]:[\\/](?![\\/])[^'"`<>|\n]*/g, '<path>')
    .replace(/(?<![\w.<>:/-])\/(?:[\w.@~+-]+\/)+[^'"`<>|\n]*/g, '<path>')
    .replace(/\\\\[^'"`<>|\n]+/g, '<path>');
  return noPaths.length > 300 ? `${noPaths.slice(0, 300)}…` : noPaths;
}

/** Room is left under the protocol's limit for the time stamp added when a message is sealed. */
export const fitsPhone = (body: unknown): boolean => Buffer.byteLength(JSON.stringify(body) ?? '') <= MAX_PLAINTEXT_BYTES - 2000;

/** Shortens a project list or a snapshot until it can be sent, and says what was left out. Anything else is returned as it was. */
export function fitForPhone(body: unknown): unknown {
  if (fitsPhone(body) || !body || typeof body !== 'object' || Array.isArray(body)) return body;
  const out: Record<string, unknown> = { ...(body as Record<string, unknown>) };
  if (Array.isArray(out.items)) {
    let items = out.items as unknown[];
    const all = items.length;
    while (items.length && !fitsPhone({ ...out, items, omitted: all })) items = items.slice(0, Math.floor(items.length / 2));
    return { ...out, items, omitted: all - items.length };
  }
  if (!out.project) return body;
  const trimmed: string[] = [];
  for (const [key, empty] of [['suggestions', []], ['receipts', []], ['queue', []], ['runs', []], ['approvals', []], ['plan', null]] as const) {
    if (fitsPhone({ ...out, trimmed })) break;
    if (key in out) { out[key] = empty; trimmed.push(key); }
  }
  const short = { ...out, trimmed };
  return fitsPhone(short) ? short : { project: { id: (out.project as { id?: unknown }).id }, error: 'This project is too large to show on a phone. Open it on the computer.' };
}

/** An error the executor throws to say why it refused, in words a person reads on their phone. */
export class Refusal extends Error { constructor(readonly code: string, message: string) { super(message); } }
