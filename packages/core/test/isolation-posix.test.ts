import { afterAll, describe, expect, it, vi } from 'vitest';

// Stands in for Linux on every CI system: POSIX paths, no links, and a platform that is not Windows.
const real = vi.hoisted(() => {
  const platform = process.platform;
  Object.defineProperty(process, 'platform', { value: 'linux' });
  return { platform };
});
vi.mock('node:path', async () => { const p = (await vi.importActual<typeof import('node:path')>('node:path')).posix; return { ...p, default: p }; });
vi.mock('node:fs', () => {
  const missing = () => { throw new Error('ENOENT'); };
  return { existsSync: () => false, lstatSync: missing, realpathSync: Object.assign(missing, { native: missing }) };
});
afterAll(() => { Object.defineProperty(process, 'platform', { value: real.platform }); });

const { shellOutside } = await import('../src/isolation.js');
const root = '/work/proj';
const run = (c: string) => shellOutside(c, root, [root], 'ps');

describe('PowerShell and cmd backslash paths outside Windows', () => {
  it('refuses a way out in a word, a cd target, a redirect or a program path', () => {
    for (const c of ['Get-Content ..\\other\\secret.txt', 'gc -Path:..\\x', 'cmd /c type ..\\x', "'..\\other\\secret.txt' | Get-Content", 'sl \\', 'Set-Location src\\..\\..; gc x', 'echo hi > ..\\x', '..\\other\\tool.exe']) expect(run(c), c).not.toBeNull();
  });
  it('keeps paths inside, and follows a cd written with backslashes', () => {
    for (const c of ['Get-Content src\\a.ts', 'cd src\\deep && cat ..\\..\\README.md', 'echo hi > out\\a.txt']) expect(run(c), c).toBeNull();
  });
  it('finds the hook folders behind backslashes', () => {
    for (const c of ['echo {} > src\\..\\.claude\\settings.local.json', 'ren src\\..\\.claude old', 'Get-ChildItem -Force .\\ | Remove-Item -Recurse']) expect(run(c), c).toMatch(/hooks/);
  });
});
