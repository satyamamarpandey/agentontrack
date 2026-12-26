import { realpathSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { loadRegistry, projectOverlap, stateDirFor } from '@agentontrack/core';

/** Called before anything is written into a folder: throws for one that registerProject would refuse, and names the way out. */
export function assertRegistrable(root: string): void {
  const real = realpathSync.native(resolve(root));
  const reg = loadRegistry();
  if (reg.some((r) => r.id === basename(stateDirFor(real)))) return;
  const o = projectOverlap(real, reg);
  if (!o) return;
  const where = o.kind === 'inside-project' ? 'is inside' : 'contains';
  throw new Error(`This folder ${where} the project "${o.project.name}" (${o.project.root}), so it cannot be a project of its own and nothing was written. Run this in ${o.project.root} instead, or take that project off the list (its files stay): agentontrack project remove ${o.project.id}`);
}
