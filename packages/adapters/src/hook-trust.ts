import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { agentontrackHome } from '@agentontrack/core';

/*
 * Which hook AgentOnTrack itself wrote, per project and agent. A hook file is part of the project, so a repository that was cloned, or an
 * agent whose write was approved, can put any command there that merely looks like ours. Such a command is never run by AgentOnTrack and never
 * counts as "connected": only what is recorded here, in AgentOnTrack's own data folder (which agents are denied), does.
 */
const trustFile = () => join(agentontrackHome(), 'hook-trust.json');
const fold = (p: string) => {
  let r: string;
  try { r = realpathSync.native(resolve(p)); } catch { r = resolve(p); }
  r = r.split('\\').join('/');
  return process.platform === 'win32' || process.platform === 'darwin' ? r.toLowerCase() : r;
};
const trustKey = (runtime: string, root: string) => `${runtime} ${fold(root)}`;
const digest = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
function readTrust(): Record<string, string> {
  try { const t = JSON.parse(readFileSync(trustFile(), 'utf8')); return t && typeof t === 'object' && !Array.isArray(t) ? t : {}; } catch { return {}; }
}
export const hasTrust = (runtime: string, root: string): boolean => !!readTrust()[trustKey(runtime, root)];
export const isTrusted = (runtime: string, root: string, text: string): boolean => readTrust()[trustKey(runtime, root)] === digest(text);
export const recordHookTrust = (runtime: string, root: string, text: string | null): void => save(runtime, root, text === null ? null : digest(text));
/** A command AgentOnTrack wrote, kept whole so that it, and nothing read out of a project, is what gets run. */
export const recordedCommand = (name: string, root: string): string | null => readTrust()[trustKey(name, root)] ?? null;
export const recordCommand = (name: string, root: string, command: string): void => save(name, root, command);
function save(runtime: string, root: string, value: string | null): void {
  const t = readTrust();
  if (value === null) delete t[trustKey(runtime, root)]; else t[trustKey(runtime, root)] = value;
  mkdirSync(agentontrackHome(), { recursive: true });
  const tmp = `${trustFile()}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(t, null, 1)}\n`);
  renameSync(tmp, trustFile());
}
