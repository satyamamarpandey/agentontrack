// What the install scripts tell a new person, and how install.ps1 reads the processor type. No download and nothing installed.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ps1 = readFileSync(resolve('scripts/release/install.ps1'), 'utf8');
const sh = readFileSync(resolve('scripts/release/install.sh'), 'utf8');

describe('install scripts', () => {
  it('name one next command', () => {
    for (const s of [ps1, sh]) expect(s).toMatch(/Next.*agentontrack.*\$(next|NEXT)/);
  });

  // The plain command installs the stable version, which may be older than `start`.
  it('never name `start` for a version that does not have it', () => {
    const versions = ['1.0.0-rc.3', '1.0.0-rc.11', '1.0.0-rc.12', '1.0.0-rc.110', '1.0.0'];
    const want = ['setup', 'setup', 'start', 'start', 'start'];
    const block = sh.slice(sh.indexOf('case "$VER" in'), sh.indexOf('# A piped script cannot change'));
    const fromSh = versions.map((v) => spawnSync('sh', ['-c', `VER=$1\n${block}printf %s "$NEXT"`, 'sh', v], { encoding: 'utf8' }).stdout);
    expect(fromSh).toEqual(want);
    if (process.platform !== 'win32') return;
    const line = ps1.split(/\r?\n/).find((l) => l.trim().startsWith('$next = '))!.trim();
    const input = versions.map((v) => `$ver = '${v}'; ${line}; $next`).join('\n');
    const out = spawnSync('powershell.exe', ['-NoProfile', '-Command', '-'], { input, encoding: 'utf8' }).stdout;
    expect(out.trim().split(/\r?\n/)).toEqual(want);
  }, 60_000);

  it('put the program on the PATH of the same window on Windows', () => {
    expect(ps1).toContain('$env:Path = "$env:Path;$bin"');
  });

  // PSReadLine's own RuntimeInformation shadows .NET's in an interactive Windows PowerShell 5.1.
  it.runIf(process.platform === 'win32')('reads the processor type from the environment, 32-bit shells included', () => {
    expect(ps1.split('\n').filter((l) => !l.startsWith('#')).join('\n')).not.toContain('RuntimeInformation');
    const lines = ps1.split(/\r?\n/);
    const at = lines.findIndex((l) => l.startsWith('$arch = '));
    const block = ["function Fail($m) { Write-Host \"FAIL $m\"; exit 1 }", ...lines.slice(at, at + 3), 'Write-Output "ok $arch"'].join('\n');
    const run = (arch: string, wow?: string) => {
      const env: NodeJS.ProcessEnv = { ...process.env, PROCESSOR_ARCHITECTURE: arch };
      delete env.PROCESSOR_ARCHITEW6432;
      if (wow) env.PROCESSOR_ARCHITEW6432 = wow;
      // Given on standard input, so no execution policy or profile takes part.
      return spawnSync('powershell.exe', ['-NoProfile', '-Command', `[scriptblock]::Create([Console]::In.ReadToEnd()).Invoke()`], { input: block, env, encoding: 'utf8' }).stdout;
    };
    expect(run('AMD64')).toContain('ok AMD64');
    expect(run('x86', 'AMD64')).toContain('ok AMD64');
    expect(run('ARM64')).toContain('ok ARM64');
    expect(run('x86')).toContain('no build for x86');
  }, 60_000);
});
