import { describe, expect, it } from 'vitest';
import { guardProgramLookup, ownCommandEnv } from '../src/program-lookup.js';

describe('program lookup on Windows', () => {
  it('stops AgentOnTrack finding programs in the current folder', () => {
    const env: NodeJS.ProcessEnv = {};
    guardProgramLookup(env, 'win32');
    expect(env.NoDefaultCurrentDirectoryInExePath).toBe('1');
  });
  it('does not change how the person\'s own check commands find programs', () => {
    const env: NodeJS.ProcessEnv = { PATH: 'x' };
    guardProgramLookup(env, 'win32');
    expect(ownCommandEnv(env)).toEqual({ PATH: 'x' });
  });
  it('keeps a value the person had set, and does nothing elsewhere', () => {
    const set: NodeJS.ProcessEnv = { NoDefaultCurrentDirectoryInExePath: '1' };
    guardProgramLookup(set, 'win32');
    expect(ownCommandEnv(set)).toEqual({ NoDefaultCurrentDirectoryInExePath: '1' });
    const unix: NodeJS.ProcessEnv = {};
    guardProgramLookup(unix, 'linux');
    expect(unix).toEqual({});
  });
});
