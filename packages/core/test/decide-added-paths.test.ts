import { expect, it } from 'vitest';
import { checkPathScope } from '../src/decide.js';
import type { ProjectState } from '../src/state.js';

it('protects the settings of agents added later even under a policy saved before them', () => {
  const saved = { policy: { protectedPaths: ['.env'] } } as unknown as ProjectState;
  for (const path of ['.qwen/settings.json', 'opencode.json', '.agents/x']) expect(checkPathScope(saved, path, true, false)).toMatch(/protected path/);
  expect(checkPathScope(saved, 'src/a.ts', true, false)).toBeNull();
});
