import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { launchCommand, npmShimTarget } from '../src/win-launch.js';

const made: string[] = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'aot-launch-')); made.push(d); return d; };
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 3 }); });

/** What npm 11 writes for a global package on Windows. */
const NPM_SHIM = (rel: string) => `@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\${rel}" %*\r\n`;

describe('launchCommand: an agent installed by npm on Windows must really start, without a shell', () => {
  it('is unchanged on every system but Windows', () => {
    if (process.platform === 'win32') return;
    expect(launchCommand('codex', ['app-server'])).toEqual({ command: 'codex', args: ['app-server'] });
  });

  it('reads an npm launcher and starts the script behind it with Node, passing every argument as given', () => {
    if (process.platform !== 'win32') return;
    const d = dir();
    mkdirSync(join(d, 'node_modules', 'pkg', 'bin'), { recursive: true });
    writeFileSync(join(d, 'node_modules', 'pkg', 'bin', 'cli.js'), 'console.log(1)');
    writeFileSync(join(d, 'tool.cmd'), NPM_SHIM('node_modules\\pkg\\bin\\cli.js'));
    const env = { ...process.env, PATH: d, PATHEXT: '.COM;.EXE;.BAT;.CMD' };
    const prompt = 'say " & calc & " now';
    const r = launchCommand('tool', ['exec', prompt], env);
    expect(r.command).toMatch(/node(\.exe)?$/i);
    expect(r.args).toEqual([join(d, 'node_modules', 'pkg', 'bin', 'cli.js'), 'exec', prompt]);
    expect(npmShimTarget(join(d, 'tool.cmd'))?.script).toBe(join(d, 'node_modules', 'pkg', 'bin', 'cli.js'));
  });

  it('reads an npm launcher for a real program (OpenCode ships one) and starts that program', () => {
    if (process.platform !== 'win32') return;
    const d = dir();
    mkdirSync(join(d, 'node_modules', '.bin'), { recursive: true }); mkdirSync(join(d, 'node_modules', 'pkg', 'bin'), { recursive: true });
    writeFileSync(join(d, 'node_modules', 'pkg', 'bin', 'tool.exe'), '');
    writeFileSync(join(d, 'node_modules', '.bin', 'tool.cmd'), '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n"%dp0%\\..\\pkg\\bin\\tool.exe"   %*\r\n');
    const env = { ...process.env, PATH: join(d, 'node_modules', '.bin'), PATHEXT: '.COM;.EXE;.BAT;.CMD' };
    expect(launchCommand('tool', ['acp', 'a & b'], env)).toEqual({ command: join(d, 'node_modules', 'pkg', 'bin', 'tool.exe'), args: ['acp', 'a & b'] });
  });

  it('starts a real program directly', () => {
    if (process.platform !== 'win32') return;
    const d = dir();
    writeFileSync(join(d, 'agent.exe'), '');
    const r = launchCommand('agent', ['-p', 'hi'], { ...process.env, PATH: d, PATHEXT: '.COM;.EXE;.BAT;.CMD' });
    expect(r.command.toLowerCase()).toBe(join(d, 'agent.exe').toLowerCase());
    expect(r.args).toEqual(['-p', 'hi']);
  });

  it('refuses a launcher it cannot read, with a plain message, instead of handing a prompt to cmd.exe', () => {
    if (process.platform !== 'win32') return;
    const d = dir();
    writeFileSync(join(d, 'odd.cmd'), '@echo off\r\nrem not an npm launcher\r\n');
    expect(() => launchCommand('odd', ['x'], { ...process.env, PATH: d, PATHEXT: '.COM;.EXE;.BAT;.CMD' })).toThrow(/cannot start safely/);
  });

  it('passes a program that is nowhere on PATH through, so the system can say so', () => {
    expect(launchCommand('definitely-not-installed-xyz', ['a'], { ...process.env, PATH: '' }).command).toBe('definitely-not-installed-xyz');
  });
});
