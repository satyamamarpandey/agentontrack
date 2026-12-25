// A delete or move with no path the classifier can read (the target comes from a pipeline) is an unknown target, never a harmless read.
import { describe, expect, it } from 'vitest';
import { classifyCommand } from '../src/index.js';

const c = (s: string) => classifyCommand(s);
describe('delete and move verbs with no readable target', () => {
  it.each(['Remove-Item', 'rm', 'Get-ChildItem | Remove-Item', 'powershell.exe -Command "Get-ChildItem | Remove-Item"', 'ls | del', 'Get-ChildItem | Move-Item'])('%s is opaque', (cmd) => {
    const r = c(cmd);
    expect(r.opaque, cmd).toBe(true);
    expect(r.effects.some((e) => e.kind === 'exec.opaque'), cmd).toBe(true);
  });
  it('a delete with a named target keeps its own effect', () => {
    expect(c('rm a.txt').effects.map((e) => e.kind)).toEqual(['fs.delete']);
    expect(c('Remove-Item -Path a.txt').effects.map((e) => e.kind)).toEqual(['fs.delete']);
    expect(c('Remove-Item -LiteralPath a.txt -Recurse').effects.map((e) => e.kind)).toEqual(['fs.delete.recursive']);
  });
  it('plain reads stay reads', () => {
    expect(c('Get-ChildItem')).toEqual({ effects: [], opaque: false });
    expect(c('cat a.txt')).toEqual({ effects: [], opaque: false });
  });
});
