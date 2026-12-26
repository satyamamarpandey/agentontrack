import { loadRegistry, saveRegistry, type Registered } from './project.js';

/**
 * Takes a project off the list. Its folder, record and isolation mark stay. For a person at the computer only: a project that is not listed
 * no longer has its hooks removed by uninstall, so the caller takes those out first.
 */
export function removeRegistered(id: string): Registered {
  const reg = loadRegistry();
  const entry = reg.find((r) => r.id === id);
  if (!entry) throw new Error('No such project');
  saveRegistry(reg.filter((r) => r.id !== id));
  return entry;
}
