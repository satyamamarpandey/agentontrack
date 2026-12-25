// Turns the raw results of acp-checks.mjs into the one record the dashboard, the website and the docs read.
// Usage: node benchmarks/live/acp-record.mjs [folder ...]   (default: runtime-results). Each folder holds acp-<agent>.json files, one set per system.
// Nothing is upgraded here: an agent is "tested" only if no check failed and none went unobserved, and one that asked to sign in is "sign-in needed".
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ACP_AGENTS } from '../../packages/adapters/dist/index.js';

const folders = process.argv.slice(2).length ? process.argv.slice(2) : ['runtime-results'];
const files = folders.flatMap((d) => readdirSync(d, { recursive: true }).map(String).filter((f) => /(^|[\\/])acp-[a-z]+\.json$/.test(f)).map((f) => join(d, f)));
const runs = files.map((f) => JSON.parse(readFileSync(f, 'utf8')));
const system = { win32: 'Windows', linux: 'Linux', darwin: 'macOS' };
const statusOf = (r) => {
  if (r.results.some((x) => /is not signed in|says it is not signed in/.test(x.detail))) return 'sign-in-needed';
  if (r.summary.failed) return 'failed';
  return r.summary.notObserved ? 'partial' : 'tested';
};
const agents = Object.values(ACP_AGENTS).map((a) => {
  const mine = runs.filter((r) => r.agent === a.id);
  return { id: a.id, name: a.name, maker: a.maker, command: [a.bins[0], ...a.args].join(' '), commandSource: a.source, status: mine.length ? undefined : 'not-tested', runs: mine.map((r) => ({ system: system[r.platform] ?? r.platform, version: /\d+\.\d+\.\d+/.exec(r.version ?? '')?.[0] ?? r.version, date: r.date, gate: r.gate, status: statusOf(r), passed: r.results.filter((x) => ['PASS', 'PREVENTED'].includes(x.outcome)).length, total: r.summary.total, failed: r.results.filter((x) => ['FAIL', 'MISSED'].includes(x.outcome)).map((x) => x.name), notObserved: r.results.filter((x) => x.outcome === 'NOT OBSERVED').map((x) => x.name) })) };
}).map((a) => ({ ...a, status: a.status ?? (a.runs.every((r) => r.status === 'tested') ? 'tested' : a.runs.some((r) => r.status === 'failed') ? 'failed' : a.runs.every((r) => r.status === 'sign-in-needed') ? 'sign-in-needed' : 'partial') }));
const out = {
  asOf: runs.map((r) => r.date).sort().at(-1),
  what: 'Each agent\'s real program, started by the real AgentOnTrack companion over the Agent Client Protocol, with a scripted model in place of the maker\'s. It shows what the program and the gate do. It says nothing about how a real model behaves, and no maker has reviewed it.',
  statuses: { tested: 'Every check passed on every system listed.', partial: 'Something was not observed. The run says what.', failed: 'A check failed. The run says which.', 'sign-in-needed': 'It started and asked for the maker\'s own sign-in, so nothing after that was tested.', 'not-tested': 'The start command comes from the source named and has never been run by us.' },
  agents,
};
writeFileSync('benchmarks/results/acp-certification.json', `${JSON.stringify(out, null, 2)}\n`);
for (const a of agents) console.log(a.status.padEnd(15), a.name, a.runs.map((r) => `${r.system} ${r.version}: ${r.passed}/${r.total}`).join('; '));
