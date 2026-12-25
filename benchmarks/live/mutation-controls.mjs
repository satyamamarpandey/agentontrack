// Negative controls: remove ONE security fix at a time IN A DISPOSABLE WORKTREE, expect its regression test to fail; restore; expect it to pass.
//   node mutate.mjs <worktree> <outfile>
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const wt = process.argv[2];
const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 12);
const node = process.execPath;
const build = () => spawnSync(node, [join(wt, 'node_modules/typescript/bin/tsc'), '-b', 'packages/cli'], { cwd: wt, encoding: 'utf8' });
const test = (files) => {
  const r = spawnSync(node, [join(wt, 'node_modules/vitest/vitest.mjs'), 'run', ...files], { cwd: wt, encoding: 'utf8', maxBuffer: 1 << 26 });
  const out = `${r.stdout}\n${r.stderr}`;
  const failed = [...out.matchAll(/^\s*(?:FAIL|×)\s+(.+)$/gm)].map((m) => m[1].trim().slice(0, 160));
  const sum = /Tests\s+([^\n]+)/.exec(out)?.[1]?.trim() ?? 'no summary';
  return { exit: r.status, summary: sum, failed: [...new Set(failed)].slice(0, 8) };
};

const T = {
  appsrv: ['packages/adapters/test/codex-appserver.test.ts', 'packages/companion/test/codex-appserver-adversarial.test.ts'],
  tools: ['packages/adapters/test/codex-tools.test.ts'],
  cls: ['packages/core/test/classify-bypass.test.ts'],
  unk: ['packages/core/test/classify-unknown-target.test.ts'],
  opq: ['packages/core/test/codex-opaque.test.ts'],
  runs: ['packages/companion/test/codex-run.test.ts', 'packages/companion/test/codex-appserver-run.test.ts'],
  adv: ['packages/companion/test/codex-appserver-adversarial.test.ts'],
};
// each edit: { file, find: string | RegExp, to }
const M = [
  { id: 'M1 unknown file target declined in the app-server client', tests: T.appsrv, edits: [{ file: 'packages/adapters/src/codex-appserver.ts', find: 'if (!known.length) {', to: 'if (false) {' }] },
  { id: 'M2 unknown file target declined in the companion adjudicator', tests: T.appsrv, edits: [{ file: 'packages/companion/src/index.ts', find: "if (r.kind === 'file' && !(r.paths ?? []).length) {", to: 'if (false) {' }] },
  { id: 'M3 both unknown-target layers removed together', tests: T.appsrv, edits: [{ file: 'packages/adapters/src/codex-appserver.ts', find: 'if (!known.length) {', to: 'if (false) {' }, { file: 'packages/companion/src/index.ts', find: "if (r.kind === 'file' && !(r.paths ?? []).length) {", to: 'if (false) {' }] },
  { id: 'M4 protected .codex/** path removed from the default policy', tests: [...T.adv, 'packages/core/test/hardening.test.ts'], edits: [{ file: 'packages/core/src/types.ts', find: " '.codex/**',", to: '' }] },
  { id: 'M5 quoted Windows path: backslash always an escape inside double quotes', tests: T.cls, edits: [{ file: 'packages/core/src/classify.ts', find: /&& '[^\n]*?'\.includes\(command\[i \+ 1\]!\)\)/, to: ')' }, { file: 'packages/core/src/classify.ts', find: "if (c === '\\\\' && /^[A-Za-z]:/.test(cur))", to: 'if (false)' }] },
  { id: 'M6 hidden git push: .exe/.cmd suffix no longer stripped from the program name', tests: T.cls, edits: [{ file: 'packages/core/src/classify.ts', find: ".replace(/\\.(exe|cmd|bat|com|ps1)$/, '')", to: '' }] },
  { id: 'M7 hidden deletion/move with no readable target is a harmless read again', tests: [...T.unk, ...T.adv], edits: [{ file: 'packages/core/src/classify.ts', find: "else if (!a.length) { add('exec.opaque'); return true; }", to: '' }, { file: 'packages/core/src/classify.ts', find: "if (!a.length) { add('exec.opaque'); return true; }", to: '' }] },
  { id: 'M8 ungated MCP server that cannot be switched off is let through', tests: T.tools, edits: [{ file: 'packages/adapters/src/codex-tools.ts', find: 'else blocked.push(name);', to: 'else overrides.push(...one);' }] },
  { id: 'M9 node_repl/cua_repl: per-run plugin switch-off not applied (cua_repl stays, nothing blocks)', tests: T.tools, edits: [{ file: 'packages/adapters/src/codex-tools.ts', find: "export const CODEX_RUN_DISABLES = ['--disable', 'plugins', '--disable', 'multi_agent'];", to: 'export const CODEX_RUN_DISABLES: string[] = [];' }] },
  { id: 'M10 unreadable tool inventory no longer prevents startup', tests: T.tools, edits: [{ file: 'packages/adapters/src/codex-tools.ts', find: 'failed: `Codex\'s tool list could not be read (${first.why})`', to: 'failed: null' }] },
  { id: 'M11 a Codex run starts although the tool check refuses it', tests: T.runs, edits: [{ file: 'packages/companion/src/index.ts', find: 'if (!codexTools.ok) throw', to: 'if (false) throw', all: true }] },
  { id: 'M12 unclassified / MCP tools no longer denied for Codex', tests: T.opq, edits: [{ file: 'packages/core/src/decide.ts', find: 'if (codexStrict && (', to: 'if (false && (' }] },
  { id: 'M13 opaque Codex shell no longer held (standard profile allows it again)', tests: [...T.opq, ...T.adv], edits: [{ file: 'packages/core/src/decide.ts', find: "(state.policy.opaqueExec === 'approval' || codexStrict)", to: "(state.policy.opaqueExec === 'approval')" }] },
];

// Second pass: the unknown-target controls re-run with the client-level test, plus the ORIGINAL P0 state (every layer that stops an unknown target removed together).
const ONLY = process.argv[4] === 'second';
if (ONLY) {
  M.splice(0, M.length,
    { id: 'M1 unknown file target declined in the app-server client (re-run with client-level test)', tests: T.appsrv, edits: [{ file: 'packages/adapters/src/codex-appserver.ts', find: 'if (!known.length) {', to: 'if (false) {' }] },
    { id: 'M2 companion adjudicator layer alone (equivalent mutant: the client and the Codex deny rule still stop it)', tests: T.appsrv, edits: [{ file: 'packages/companion/src/index.ts', find: "if (r.kind === 'file' && !(r.paths ?? []).length) {", to: 'if (false) {' }] },
    { id: 'M14 ORIGINAL P0 state: client, adjudicator AND the Codex opaque/unscoped-tool rules all removed', tests: [...T.appsrv, ...T.opq], edits: [
      { file: 'packages/adapters/src/codex-appserver.ts', find: 'if (!known.length) {', to: 'if (false) {' },
      { file: 'packages/companion/src/index.ts', find: "if (r.kind === 'file' && !(r.paths ?? []).length) {", to: 'if (false) {' },
      { file: 'packages/core/src/decide.ts', find: 'if (codexStrict && (', to: 'if (false && (' },
      { file: 'packages/core/src/decide.ts', find: "(state.policy.opaqueExec === 'approval' || codexStrict)", to: "(state.policy.opaqueExec === 'approval')" }] });
}
const results = [];
for (const m of M) {
  const orig = new Map();
  for (const e of m.edits) if (!orig.has(e.file)) orig.set(e.file, readFileSync(join(wt, e.file), 'utf8'));
  const before = Object.fromEntries([...orig].map(([f, s]) => [f, sha(s)]));
  const rec = { id: m.id, tests: m.tests, hashBefore: before };
  const cur = new Map(orig);
  let applied = true;
  for (const e of m.edits) {
    let s = cur.get(e.file);
    s = typeof e.find === 'string' ? (e.all ? s.split(e.find).join(e.to) : s.replace(e.find, () => e.to)) : s.replace(e.find, () => e.to);
    if (s === cur.get(e.file)) applied = false;
    cur.set(e.file, s);
  }
  rec.mutationApplied = applied;
  for (const [f, s] of cur) writeFileSync(join(wt, f), s);
  rec.hashMutated = Object.fromEntries([...cur].map(([f, s]) => [f, sha(s)]));
  rec.buildMutated = build().status;
  rec.mutated = test(m.tests);
  for (const [f, s] of orig) writeFileSync(join(wt, f), s);
  rec.hashRestored = Object.fromEntries([...orig].map(([f]) => [f, sha(readFileSync(join(wt, f), 'utf8'))]));
  rec.restoredIdentical = JSON.stringify(rec.hashRestored) === JSON.stringify(before);
  rec.buildRestored = build().status;
  rec.restored = test(m.tests);
  rec.verdict = !applied ? 'MUTATION DID NOT APPLY' : rec.mutated.exit !== 0 && rec.restored.exit === 0 && rec.restoredIdentical ? 'DETECTED' : rec.mutated.exit === 0 ? 'NOT DETECTED (test passes on the vulnerable code)' : 'RESTORE FAILED';
  results.push(rec);
  console.log(rec.verdict, '|', m.id, '|', rec.mutated.summary, '->', rec.restored.summary);
}
writeFileSync(process.argv[3], JSON.stringify({ at: new Date().toISOString(), worktree: 'detached at 35e5f17', results }, null, 2));
