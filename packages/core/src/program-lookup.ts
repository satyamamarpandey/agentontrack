// Windows looks for a program in the current folder before PATH, and agents can write to project folders: a `git.exe` left there would run
// instead of Git, outside every gate. This variable, set in our own process, stops that lookup for every program AgentOnTrack starts.
const NAME = 'NoDefaultCurrentDirectoryInExePath';
const OURS = 'AGENTONTRACK_SET_LOOKUP_GUARD';

/** Called once, when the program starts. A value the person had set already is left as theirs. */
export function guardProgramLookup(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): void {
  if (platform !== 'win32' || env[NAME]) return;
  env[NAME] = '1';
  env[OURS] = '1';
}

/** The environment for a command the person wrote themselves: it finds programs as it would in their own terminal. */
export function ownCommandEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out = { ...env };
  if (out[OURS]) { delete out[NAME]; delete out[OURS]; }
  return out;
}
