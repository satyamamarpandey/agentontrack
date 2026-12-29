// What the install scripts tell a new person, and how install.ps1 reads the processor type. No download and nothing installed.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ps1 = readFileSync(resolve('scripts/release/install.ps1'), 'utf8');
const sh = readFileSync(resolve('scripts/release/install.sh'), 'utf8');

describe('install scripts', () => {
  it('name one next command', () => {
    for (const s of [ps1, sh]) {
      expect(s).toMatch(/Next.*start/);
      expect(s).not.toContain('agentontrack setup');
    }
  });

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
