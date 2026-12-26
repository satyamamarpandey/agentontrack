import { spawn } from 'node:child_process';
import { join } from 'node:path';

/**
 * While the dashboard runs, the computer is asked not to sleep from idleness, through a small helper process that ends when the dashboard does.
 * A closed lid or a low battery still sleeps it.
 */
export function keepAwakeCommand(platform: NodeJS.Platform, pid: number, env: NodeJS.ProcessEnv = process.env): { bin: string; args: string[] } | null {
  if (platform === 'win32') {
    // ES_CONTINUOUS | ES_SYSTEM_REQUIRED, which lasts as long as this PowerShell process. Written without double quotes, so no quoting can change it.
    const script = `$q = [char]34; $m = '[System.Runtime.InteropServices.DllImport(' + $q + 'kernel32.dll' + $q + ')] public static extern uint SetThreadExecutionState(uint flags);'; $s = Add-Type -Name Power -Namespace AgentOnTrack -PassThru -MemberDefinition $m; $null = $s::SetThreadExecutionState([uint32]2147483649); Wait-Process -Id ${Math.trunc(pid)}`;
    return { bin: join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), args: ['-NoProfile', '-NonInteractive', '-Command', script] };
  }
  if (platform === 'darwin') return { bin: '/usr/bin/caffeinate', args: ['-i', '-w', String(pid)] };
  if (platform === 'linux') return { bin: 'systemd-inhibit', args: ['--what=idle', '--who=AgentOnTrack', '--why=AgentOnTrack dashboard is running', '--mode=block', 'tail', `--pid=${pid}`, '-f', '/dev/null'] };
  return null;
}

export interface Helper { kill(): unknown; on(event: 'error' | 'exit', fn: () => void): unknown }
const spawnHelper = (bin: string, args: string[]): Helper => spawn(bin, args, { stdio: 'ignore', windowsHide: true });

/** Follows the setting while the dashboard runs, so turning it on or off needs no restart. Returns the function that ends it. */
export function keepAwakeWhile(wanted: () => boolean, o: { platform?: NodeJS.Platform; pid?: number; everyMs?: number; start?: (bin: string, args: string[]) => Helper; warn?: (s: string) => void } = {}): () => void {
  let helper: Helper | null = null;
  let failed = false;
  const stop = () => { const h = helper; helper = null; try { h?.kill(); } catch { /* already gone */ } };
  const check = () => {
    if (!wanted()) { failed = false; stop(); return; }
    if (helper || failed) return;
    const c = keepAwakeCommand(o.platform ?? process.platform, o.pid ?? process.pid);
    if (!c) return;
    const h = (o.start ?? spawnHelper)(c.bin, c.args);
    helper = h;
    const gone = () => { if (helper !== h) return; helper = null; failed = true; (o.warn ?? console.log)('Keep-awake stopped working, so this computer may sleep when idle.'); };
    h.on('error', gone);
    h.on('exit', gone);
  };
  check();
  const timer = setInterval(check, o.everyMs ?? 30_000);
  timer.unref();
  return () => { clearInterval(timer); stop(); };
}
