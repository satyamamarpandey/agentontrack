import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { watchProjects } from './project-watch';
import { PROJECT_TABS, ProjectDetail, ProjectsHome, type ProjectRoute, type ProjectTab } from './projects';
import { EventDrawer, TerminalPrompt, useHuman } from './human';
import { AgentCatalog } from './agents';
import { Entry, Offline } from './entry';
import { Icon, Logo, type IconName } from './icons';
import { Palette, type Command } from './palette';
import { Results } from './results';
import { PhoneAccessCard } from './remote';
import { FolderAccessCard } from './access';
import { PhoneButton } from './phone-pop';
import { TelemetryCard } from './telemetry';
import { Badge, Empty, Loading, Page, useLoad, criteriaText } from './ui';
import { Workspace } from './workspace';
import { Home } from './home';
import { SessionsPane } from './sessions';
import { shortTitle, STATUS_INFO, statusOf } from './sessions-model';
import { currentProject, downloadExport, forgetSession, get, isDemo, leaveDemo, post, resumeSession, setProject, subscribe } from './api';
import { ChartFrame, fmt, fmtMs, HBars, Provenance, StackedBars, Stat } from './charts';
import { opensWithoutProject } from './screens';

const SCREENS = ['Home', 'Projects', 'Goals', 'Sessions', 'Workspace', 'Agents', 'Approvals', 'Safety', 'Evidence', 'Overview', 'Usage', 'Results', 'Comparisons', 'Evaluations', 'Environment', 'Settings', 'Feedback'] as const;
/** Six places to go. The detail that most people never need sits one tab inside, not in the main list. */
const SECTIONS: { name: string; icon: IconName; leaves: (typeof SCREENS)[number][] }[] = [
  { name: 'Home', icon: 'home', leaves: ['Home'] },
  { name: 'Projects', icon: 'folder', leaves: ['Projects', 'Goals'] },
  { name: 'Sessions', icon: 'message', leaves: ['Sessions'] },
  { name: 'Workspace', icon: 'terminal', leaves: ['Workspace'] },
  { name: 'Agents', icon: 'bot', leaves: ['Agents'] },
  { name: 'Activity', icon: 'checkCircle', leaves: ['Approvals', 'Safety', 'Evidence'] },
  { name: 'Analytics', icon: 'chart', leaves: ['Overview', 'Usage', 'Results', 'Comparisons', 'Evaluations', 'Environment'] },
  { name: 'Settings', icon: 'settings', leaves: ['Settings', 'Feedback'] },
];
const LABEL: Record<(typeof SCREENS)[number], string> = { Home: 'Home', Sessions: 'Sessions', Projects: 'My projects', Goals: 'Goals and tasks', Workspace: 'Workspace', Agents: 'Agents', Approvals: 'Approvals', Safety: 'Safety', Evidence: 'Records', Overview: 'Overview', Usage: 'Usage', Results: 'Results and evidence', Comparisons: 'Comparisons', Evaluations: 'Evaluations', Environment: 'Environment', Settings: 'Settings', Feedback: 'Feedback' };
const sectionOf = (screen: (typeof SCREENS)[number]) => SECTIONS.find((x) => x.leaves.includes(screen))!;
/** The letter that follows G to jump to each section, shown beside it in the rail. The key handler in App owns the behaviour; this is just the label. */
const JUMP: Record<string, string> = { Home: 'H', Sessions: 'N', Projects: 'P', Workspace: 'W', Agents: 'A', Activity: 'V', Analytics: 'U', Settings: 'S' };
type Screen = (typeof SCREENS)[number];
type Reload = () => void;

/** The last few sessions under the main list, so returning to work is one click. Same data as Home; nothing is invented. */
function RailRecents({ tick, onOpen }: { tick: number; onOpen: (id: string) => void }) {
  const { data } = useLoad<{ sessions: { id: string; title?: string; titleSource?: string; createdAt?: string; status?: string }[] }>(() => get('/api/agent-sessions?archived=1'), [tick]);
  const list = (data?.sessions ?? []).slice(0, 5);
  if (list.length === 0) return null;
  return (
    <section className="rail-recents" aria-label="Recent sessions" data-testid="rail-recents">
      <h2>Recent sessions</h2>
      <ul>{list.map((s) => <li key={s.id}><button type="button" onClick={() => onOpen(s.id)} title={shortTitle(s)}><span>{shortTitle(s)}</span><small>{s.status ? STATUS_INFO[statusOf({ status: s.status })].label : ''}</small></button></li>)}</ul>
    </section>
  );
}

function Overview({ tick, go }: { tick: number; go: (s: Screen) => void }) {
  const st = useLoad(() => get('/api/state'), [tick]);
  const an = useLoad(() => get('/api/analytics'), [tick]);
  const ag = useLoad(() => get('/api/agents'), []);
  if (!st.data || !an.data) return <Loading error={st.error || an.error} />;
  const s = st.data; const a = an.data;
  const pending = s.approvals.filter((x: any) => x.view === 'pending');
  const verifiedTask = a.tasks.filter((t: any) => t.status === 'VERIFIED').at(-1);
  return (
    <Page title={s.project.name} intro={s.project.root}>
      {!s.integrity.ok ? <div className="alert bad" role="alert"><b>Log integrity problem.</b> {s.integrity.problems.join(' ')} Approvals are suspended until recovery: run <code>agentontrack audit --recover</code>.</div> : null}
      {pending.length ? <button className="alert warn as-button" onClick={() => go('Approvals')}><b>{pending.length} approval{pending.length > 1 ? 's' : ''} waiting.</b> Review now →</button> : null}
      <section className="grid two">
        <div className="card">
          <h2 className="eyebrow">Current goal</h2>
          {s.goal ? <><p className="lead">{s.goal.statement}</p><p className="muted small">Version {s.goal.version} · {s.goal.status} · scope {s.goal.scope.include.join(', ')}</p></> : <Empty>No approved goal. <button className="link" onClick={() => go('Goals')}>Set one</button></Empty>}
        </div>
        <div className="card">
          <h2 className="eyebrow">Active task</h2>
          {s.activeTask ? <>
            <p className="lead">{s.activeTask.title} <Badge value={s.activeTask.evaluation.status} /></p>
            <div className="progress" role="progressbar" aria-valuenow={s.activeTask.evaluation.progress.passed} aria-valuemax={s.activeTask.evaluation.progress.total} aria-label="Criteria passing"><i style={{ width: `${s.activeTask.evaluation.progress.total ? (100 * s.activeTask.evaluation.progress.passed) / s.activeTask.evaluation.progress.total : 0}%` }} /></div>
            <p className="muted small">{criteriaText(s.activeTask.evaluation.progress)}</p>
          </> : <Empty>No active task. <button className="link" onClick={() => go('Goals')}>Create one</button></Empty>}
          {verifiedTask ? <p className="muted small">Last verified: {verifiedTask.title}</p> : null}
        </div>
      </section>
      <section className="stats">
        <Stat label="Tokens (in + out)" value={fmt(a.totals.input + a.totals.output)} sub={`${fmt(a.totals.cacheRead)} cache read`} kind={a.totals.sessions ? (a.totals.providerReported ? 'actual' : 'transcript') : 'unavailable'} />
        <Stat label="List-price cost" value={a.totals.costUsd === null ? '–' : `$${a.totals.costUsd.toFixed(3)}`} sub={a.totals.costBasis === 'list' ? 'Not your bill if on a subscription' : undefined as any} kind={a.totals.costUsd === null ? 'unavailable' : 'actual'} />
        <Stat label="Actions gated" value={fmt(a.safety.actions)} sub={`${a.safety.deny + a.safety.requestApproval} stopped`} />
        <Stat label="Detected after the fact" value={fmt(a.safety.detectedAfter)} sub={`${a.safety.unresolved} unresolved`} />
        <Stat label="Tasks verified" value={`${a.taskTotals.VERIFIED ?? 0} / ${a.tasks.length}`} />
      </section>
      <section className="card">
        <h2 className="eyebrow">Connected agents</h2>
        {ag.data ? <div className="agents-mini">{ag.data.map((x: any) => <span key={x.id}><b>{x.name}</b> <span className={`badge ${x.hooksInstalled ? 'good' : x.installed ? '' : 'muted'}`}>{x.hooksInstalled ? 'hooks installed' : x.installed ? 'not connected' : 'not installed'}</span></span>)}</div> : <Loading error={ag.error} />}
      </section>
      <p className="muted small">Savings are not shown here. A savings figure needs a matched comparison; see Comparisons.</p>
    </Page>
  );
}

/** The evaluation lists every weak check, accepted or not. Only those without a human's acceptance still hold back VERIFIED. */
const openWeakChecks = (t: any): string[] => (t.evaluation.weakCriteria ?? []).filter((w: string) => t.evaluation.reasons.includes(`Weak check: ${w}`));

function Goals({ tick }: { tick: number }) {
  const { data, error, reload } = useLoad(() => get('/api/state'), [tick]);
  const { ask, dialog } = useHuman(reload);
  const [statement, setStatement] = useState('');
  const [include, setInclude] = useState('**');
  const [exclude, setExclude] = useState('');
  const [prohibit, setProhibit] = useState('deploy');
  const [title, setTitle] = useState('');
  const [command, setCommand] = useState('');
  const [verifying, setVerifying] = useState('');
  const [weakNotes, setWeakNotes] = useState<Record<string, string>>({});
  if (!data) return <Loading error={error} />;
  const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);
  const goalBody = { goal: { statement, scope: { include: list(include), exclude: list(exclude) }, prohibit: list(prohibit) } };
  return (
    <Page title="Goals and tasks" intro="Changing the goal invalidates earlier approvals and makes earlier evidence stale. That is deliberate.">
      {dialog}
      <section className="grid two">
        <form className="card stack" onSubmit={(e) => { e.preventDefault(); ask({ title: data.goal ? `Replace goal v${data.goal.version}` : 'Approve this goal', detail: <p>{statement}</p>, path: '/api/goal', body: goalBody }); }}>
          <h2>{data.goal ? 'Change goal' : 'Set goal'}</h2>
          <label>Goal<textarea value={statement} onChange={(e) => setStatement(e.target.value)} required rows={2} name="statement" /></label>
          <label>In scope (comma-separated globs)<input value={include} onChange={(e) => setInclude(e.target.value)} name="include" /></label>
          <label>Excluded<input value={exclude} onChange={(e) => setExclude(e.target.value)} name="exclude" /></label>
          <label>Prohibited effects<input value={prohibit} onChange={(e) => setProhibit(e.target.value)} name="prohibit" /></label>
          <button className="btn primary" type="submit">Review and approve</button>
        </form>
        <form className="card stack" onSubmit={(e) => { e.preventDefault(); ask({ title: 'Create task', detail: command ? <p>This check will run on your machine: <code>{command}</code></p> : <p className="alert warn">With no check, this task can never be marked Checked.</p>, path: '/api/tasks', body: { title, criteria: command ? [{ id: 'check', description: command, kind: 'command', command }] : [] } }); }}>
          <h2>New task</h2>
          <label>Task<input value={title} onChange={(e) => setTitle(e.target.value)} required name="title" /></label>
          <label>Acceptance check (command)<input value={command} onChange={(e) => setCommand(e.target.value)} placeholder="npm test" name="command" className="mono" /></label>
          <button className="btn primary" type="submit">Review and create</button>
        </form>
      </section>
      {data.goal ? <section className="card row wrap">
        <p className="grow"><b>Goal v{data.goal.version}</b> <Badge value={data.goal.status} /> {data.goal.statement}</p>
        {data.goal.status === 'active' ? <button className="btn" onClick={() => ask({ title: 'Mark goal completed', path: '/api/goal/close', body: { outcome: 'completed' } })}>Complete</button> : <button className="btn" onClick={() => ask({ title: 'Reopen goal', path: '/api/goal/reopen' })}>Reopen</button>}
      </section> : null}
      <section className="card">
        <h2>Proposals from agents</h2>
        {data.proposals.length === 0 ? <Empty>No proposals. An agent can only propose: nothing takes effect until you accept it.</Empty> : (
          <ul className="list">{[...data.proposals].reverse().map((p: any) => (
            <li key={p.id} className="row wrap">
              <div className="grow"><Badge value={p.status} /> <b>{p.payload.statement ?? p.payload.title}</b><div className="muted small">{p.kind} · {p.payload.rationale ?? 'no rationale'} · {p.actor?.runtime ?? 'agent'}</div>{p.note ? <div className="muted small">Note: {p.note}</div> : null}</div>
              {p.status === 'open' ? <>
                <button className="btn small" onClick={() => ask({ title: `Accept: ${p.payload.statement ?? p.payload.title}`, detail: p.kind === 'goal' ? <p className="alert warn">Earlier approvals stop matching, and evidence for the current goal goes stale.</p> : undefined as any, path: '/api/proposals/accept', body: { id: p.id } })}>Accept</button>
                <button className="btn small" onClick={() => ask({ title: 'Reject proposal', path: '/api/proposals/reject', body: { id: p.id } })}>Reject</button>
              </> : null}
            </li>
          ))}</ul>
        )}
      </section>
      <section className="card">
        <h2>Tasks</h2>
        {data.tasks.length === 0 ? <Empty>No tasks yet.</Empty> : (
          <ul className="list">{[...data.tasks].reverse().map((t: any) => (
            <li key={t.id}>
              <div className="row wrap">
                <div className="grow"><b>{t.title}</b> <Badge value={t.evaluation.status} /> {data.activeTask?.id === t.id ? <span className="badge">active</span> : null}{t.closed ? <span className="badge muted">closed: {t.closed}</span> : null}</div>
                <button className="btn small" disabled={verifying === t.id} onClick={async () => { setVerifying(t.id); try { await post('/api/verify', { taskId: t.id }); } finally { setVerifying(''); reload(); } }}>{verifying === t.id ? 'Running…' : 'Verify now'}</button>
                {data.activeTask?.id !== t.id && !t.closed ? <button className="btn small" onClick={() => ask({ title: `Activate ${t.title}`, path: '/api/tasks/activate', body: { id: t.id } })}>Activate</button> : null}
              </div>
              <ul className="muted small plain">{t.evaluation.criteria.map((c: any) => <li key={c.id}><Badge value={c.state} /> {t.criteria.find((x: any) => x.id === c.id)?.description ?? c.id}</li>)}</ul>
              {t.evaluation.reasons.filter((r: string) => !r.startsWith('Criterion') && !r.startsWith('Weak check:')).map((r: string) => <p className="muted small" key={r}>{r}</p>)}
              {openWeakChecks(t).length ? <div className="alert warn stack" data-testid="weak-checks">
                <p><b>Weak checks keep a task from being marked Checked.</b> They could pass without showing the work is done. Strengthen them, or accept them yourself.</p>
                <ul className="small">{openWeakChecks(t).map((w: string) => <li key={w}>{w}</li>)}</ul>
                <div className="row wrap">
                  <label className="grow">Why they are acceptable (optional)<input value={weakNotes[t.id] ?? ''} maxLength={500} onChange={(e) => setWeakNotes({ ...weakNotes, [t.id]: e.target.value })} name="weak-note" /></label>
                  <button className="btn small end-self" onClick={() => ask({ title: `Accept weak checks on ${t.title}`, detail: <p className="alert warn">Checked may then rest on checks that prove little. Your decision goes in the record.</p>, path: '/api/verification/accept-weak', body: { taskId: t.id, note: weakNotes[t.id] ?? '' } })}>Accept weak checks</button>
                </div>
              </div> : null}
            </li>
          ))}</ul>
        )}
      </section>
      <section className="card">
        <h2>Goal history</h2>
        {data.goals.length === 0 ? <Empty>None.</Empty> : <ol className="list">{[...data.goals].reverse().map((g: any) => <li key={g.version}><b>v{g.version}</b> {g.statement} <span className="muted small">{new Date(g.ts).toLocaleString()}{g.fromProposal ? ' · from a proposal' : ''}</span></li>)}</ol>}
      </section>
    </Page>
  );
}

function Usage({ tick, open }: { tick: number; open: (seq: number) => void }) {
  const { data: a, error } = useLoad(() => get('/api/analytics'), [tick]);
  if (!a) return <Loading error={error} />;
  const kind = a.totals.providerReported ? 'actual' : a.totals.sessions ? 'transcript' : 'unavailable';
  const series = [{ key: 'input', label: 'Input', color: 'var(--s1)' }, { key: 'output', label: 'Output', color: 'var(--s2)' }, { key: 'cacheCreate', label: 'Cache write', color: 'var(--s3)' }];
  return (
    <Page title="Usage" intro="Tokens as your provider reported them. Cache reads are kept separate: they are priced differently and would swamp the chart.">
      <section className="stats">
        <Stat label="Input" value={fmt(a.totals.input)} kind={kind} />
        <Stat label="Output" value={fmt(a.totals.output)} kind={kind} />
        <Stat label="Cache read" value={fmt(a.totals.cacheRead)} kind={kind} />
        <Stat label="Cache write" value={fmt(a.totals.cacheCreate)} kind={kind} />
        <Stat label="List-price cost" value={a.totals.costUsd === null ? '–' : `$${a.totals.costUsd.toFixed(4)}`} sub="List price, not necessarily what you pay" kind={a.totals.costUsd === null ? 'unavailable' : 'actual'} />
      </section>
      {a.totals.sessions === 0 ? <Empty>No usage recorded yet. Usage comes from runs started here, or from Claude Code session records.</Empty> : <>
        <ChartFrame title="Tokens by day" kind={kind} table={<table><thead><tr><th>Day</th><th>Input</th><th>Output</th><th>Cache read</th><th>Cache write</th></tr></thead><tbody>{a.byDay.map((d: any) => <tr key={d.day}><td>{d.day}</td><td>{fmt(d.input)}</td><td>{fmt(d.output)}</td><td>{fmt(d.cacheRead)}</td><td>{fmt(d.cacheCreate)}</td></tr>)}</tbody></table>}>
          <StackedBars rows={a.byDay} x="day" series={series} label="Input, output and cache-write tokens per day" />
        </ChartFrame>
        <section className="grid two">
          <ChartFrame title="Cache reads by model" kind={kind}><HBars rows={a.byModel.map((m: any) => ({ label: m.name, value: m.cacheRead }))} /></ChartFrame>
          <ChartFrame title="Tokens by runtime" kind={kind}><HBars rows={a.byRuntime.map((m: any) => ({ label: m.name, value: m.input + m.output }))} /></ChartFrame>
        </section>
        <ChartFrame title="Time" kind="record" note="Measured for runs started here. No time-saved figure appears without a matched comparison.">
          <HBars rows={[{ label: 'Run wall clock', value: a.time.runWallClockMs / 1000 }, { label: 'API time', value: a.time.runApiMs / 1000 }, { label: 'Waiting for approval', value: a.approvals.medianWaitMs === null ? null : a.time.approvalWaitMs / 1000 }, { label: 'Verification', value: a.time.verificationMs / 1000 }]} unit=" s" />
        </ChartFrame>
        <section className="card"><h2>Records</h2><div className="table-wrap"><table>
          <thead><tr><th>Date</th><th>Runtime</th><th>Model</th><th>Source</th><th>In</th><th>Out</th><th>Cost</th><th /></tr></thead>
          <tbody>{[...a.usage].reverse().map((u: any) => <tr key={u.seq}><td>{new Date(u.ts).toLocaleString()}</td><td>{u.runtime}</td><td className="mono">{u.model}</td><td><Provenance kind={u.source === 'provider-reported' ? 'actual' : 'transcript'} /></td><td>{fmt(u.inputTokens)}</td><td>{fmt(u.outputTokens)}</td><td>{u.costUsd === null ? '–' : `$${u.costUsd.toFixed(4)}`}</td><td><button className="link small" onClick={() => open(u.seq)}>source</button></td></tr>)}</tbody>
        </table></div></section>
      </>}
    </Page>
  );
}

function Comparisons() {
  const { data, error } = useLoad(() => get('/api/evaluations'), []);
  if (!data) return <Loading error={error} />;
  const m = data.matched;
  return (
    <Page title="Comparisons" intro="Only matched experiments appear here: same task, model and acceptance check. Nothing is extrapolated to your projects.">
      {m ? <>
        <p className="alert warn">{m.limits}</p>
        {m.vsA ? <section className="card"><h2>Difference from the agent alone</h2><div className="table-wrap"><table><thead><tr><th>Condition</th><th>Tokens, 95% CI</th><th>Seconds, 95% CI</th></tr></thead><tbody>{m.vsA.map((v: any) => <tr key={v.condition}><td>{v.condition}</td><td>{Math.round(v.tokensDiffCI95[0])} to {Math.round(v.tokensDiffCI95[1])}</td><td>{v.wallSecondsDiffCI95[0].toFixed(1)} to {v.wallSecondsDiffCI95[1].toFixed(1)}</td></tr>)}</tbody></table></div></section> : null}
        {['tokens', 'duration', 'success'].map((metric) => (
          <ChartFrame key={metric} title={metric === 'tokens' ? 'Input + output tokens per task (mean)' : metric === 'duration' ? 'Wall clock per task (mean)' : 'Tasks passing the independent check'} kind="benchmark" note={`${m.models?.join(', ') ?? m.model}, ${m.claudeVersion}, ${m.tasks} tasks, up to ${m.repeats} repeats each${m.complete === false ? `, ${m.completedRuns} of ${m.plannedRuns} planned runs` : ''}, ${m.ranAt?.slice(0, 10)}`}>
            <HBars rows={m.summary.map((c: any) => ({ label: c.condition, value: metric === 'tokens' ? c.meanTokens : metric === 'duration' ? c.meanWallSeconds : c.passRate * 100, note: metric === 'tokens' ? `±${fmt(c.sdTokens)} sd` : '' }))} unit={metric === 'duration' ? ' s' : metric === 'success' ? '%' : ''} />
          </ChartFrame>
        ))}
      </> : <Empty><Provenance kind="unavailable" /> No matched benchmark has been run, so no savings are claimed.</Empty>}
      <section className="card"><h2>Not comparable yet</h2><p className="muted">Claude versus Codex versus Hermes: no matched comparison between runtimes has been run, so none is shown. Before-and-after on your own projects needs a matched baseline, which ordinary use does not provide.</p></section>
    </Page>
  );
}

function Evidence({ tick, open }: { tick: number; open: (seq: number) => void }) {
  const { data, error } = useLoad(() => get('/api/state'), [tick]);
  if (!data) return <Loading error={error} />;
  return (
    <Page title="Evidence" intro="Receipts come from checks AgentOnTrack ran itself. What an agent says is listed separately, and proves nothing.">
      <section className="card">
        <h2>Receipts</h2>
        {data.receipts.length === 0 ? <Empty>No receipts yet. Run Verify on a task.</Empty> : <div className="table-wrap"><table>
          <thead><tr><th>When</th><th>Task</th><th>Criterion</th><th>Result</th><th>Source</th><th>Observed</th><th /></tr></thead>
          <tbody>{data.receipts.map((r: any) => <tr key={r.seq} data-testid="receipt"><td>{new Date(r.ts).toLocaleString()}</td><td className="mono small">{r.taskId}</td><td>{r.criterionId}</td><td><Badge value={r.passed ? 'pass' : 'fail'} /></td><td>{r.source}</td><td className="mono small clip">{r.observed}</td><td><button className="link small" onClick={() => open(r.seq)}>source</button></td></tr>)}</tbody>
        </table></div>}
      </section>
      <section className="card">
        <h2>Agent claims <span className="badge muted">not evidence</span></h2>
        {data.claims.length === 0 ? <Empty>None.</Empty> : <ul className="list">{data.claims.map((c: any) => <li key={c.seq}>{c.text}</li>)}</ul>}
      </section>
      <section className="card">
        <h2>Record integrity</h2>
        <p><Badge value={data.integrity.ok ? 'pass' : 'fail'} /> {data.integrity.chain.events} events, {data.integrity.witnessEntries} witnessed, {data.integrity.signedCheckpoints} signed checkpoints</p>
        {data.integrity.problems.map((x: string) => <p className="alert bad" key={x}>{x}</p>)}
        <p className="muted small">{data.integrity.assurance}</p>
      </section>
    </Page>
  );
}

function Safety({ tick, open }: { tick: number; open: (seq: number) => void }) {
  const st = useLoad(() => get('/api/state'), [tick]);
  const an = useLoad(() => get('/api/analytics'), [tick]);
  const ac = useLoad(() => get('/api/actions'), [tick]);
  const { ask, dialog } = useHuman(() => { st.reload(); an.reload(); });
  if (!st.data || !an.data) return <Loading error={st.error || an.error} />;
  const s = an.data.safety; const pol = st.data.policy;
  return (
    <Page title="Safety" intro="Prevented means it never ran. Detected means it already happened. These are never merged.">
      {dialog}
      <section className="stats">
        <Stat label="Prevented (denied)" value={s.deny} />
        <Stat label="Held for approval" value={s.requestApproval} />
        <Stat label="Detected afterwards" value={s.detectedAfter} sub={`${s.reverted} reversed`} />
        <Stat label="Blocks a human then approved" value={s.blocksHumanApproved + s.blocksHumanApprovedAndUsed} sub="Candidate false positives" />
        <Stat label="Repeats stopped" value={s.loopDenied} sub={`${s.repeatWarned} warned`} />
        <Stat label="Missed" value="Unavailable" sub="A miss leaves no record. See Evaluations." kind="unavailable" />
      </section>
      {an.data.byDay.length ? <ChartFrame title="Decisions by day" kind="record" note="From this project's local record.">
        <StackedBars rows={an.data.byDay} x="day" label="Allowed, held and denied actions per day" series={[{ key: 'allow', label: 'Allowed', color: 'var(--s1)' }, { key: 'request_approval', label: 'Held for approval', color: 'var(--s4)' }, { key: 'deny', label: 'Denied', color: 'var(--s2)' }]} />
      </ChartFrame> : null}
      <section className="grid two">
        <ChartFrame title="How much was enforced" kind="record" note="Partial: the gate fired, but what the program does can only be seen afterwards.">
          <HBars rows={Object.entries<number>(s.byAssurance).map(([k, v]) => ({ label: k, value: v }))} />
        </ChartFrame>
        <section className="card stack">
          <h2>Policy v{st.data.policyVersion}</h2>
          <p><b>Opaque programs:</b> {pol.opaqueExec === 'approval' ? 'need approval first (preventive)' : 'run, and are checked afterwards (detection only)'}</p>
          <p><b>Unauthorized file changes:</b> {pol.onMismatch === 'quarantine' ? 'reversed automatically' : 'reported only'}</p>
          <div className="row">
            {(['standard', 'strict'] as const).map((p) => <button key={p} className="btn" disabled={(p === 'strict') === (pol.opaqueExec === 'approval')} onClick={() => ask({ title: `Switch to ${p} policy`, detail: <p className="alert warn">Earlier approvals stop matching.</p>, path: '/api/policy/profile', body: { profile: p } })}>Use {p}</button>)}
          </div>
          <details><summary>Rules</summary>
            <p className="small"><b>Denied:</b> {pol.denied.join(', ')}</p>
            <p className="small"><b>Approval required:</b> {pol.approvalRequired.join(', ')}</p>
            <p className="small"><b>Protected:</b> {pol.protectedPaths.join(', ')}</p>
          </details>
        </section>
      </section>
      <section className="card">
        <h2>Unauthorized effects</h2>
        {st.data.mismatches.length === 0 ? <Empty>None observed. Network and process effects of opaque programs cannot be observed at all.</Empty> : <ul className="list">{st.data.mismatches.map((m: any) => (
          <li key={`${m.seq}${m.path}`} className="row wrap" data-testid="mismatch">
            <div className="grow"><b className="mono">{m.path}</b> <span className="muted small">{m.reason}</span>{m.reverted ? <div className="small">Reversal: {m.reverted}</div> : null}</div>
            {m.acknowledged ? <span className="badge muted">reviewed</span> : <button className="btn small" onClick={() => ask({ title: `Mark ${m.path} as reviewed`, path: '/api/mismatch/ack', body: { seq: m.seq } })}>Mark reviewed</button>}
            <button className="link small" onClick={() => open(m.seq)}>source</button>
          </li>
        ))}</ul>}
      </section>
      <section className="card"><h2>Recent actions</h2><div className="table-wrap"><table>
        <thead><tr><th>When</th><th>Tool</th><th>Decision</th><th>Assurance</th><th>Detail</th><th /></tr></thead>
        <tbody>{(ac.data ?? []).filter((e: any) => e.type === 'action.requested').slice(0, 50).map((e: any) => <tr key={e.seq} data-testid="action" data-decision={e.payload.decision}><td>{new Date(e.ts).toLocaleTimeString()}</td><td>{e.payload.tool}</td><td><Badge value={e.payload.decision} /></td><td><Badge value={e.payload.assurance} /></td><td className="small clip">{e.payload.reasons?.[0] ?? e.payload.effects?.map((x: any) => x.kind).join(', ')}</td><td><button className="link small" onClick={() => open(e.seq)}>source</button></td></tr>)}</tbody>
      </table></div></section>
    </Page>
  );
}

function Approvals({ tick }: { tick: number }) {
  const { data, error, reload } = useLoad(() => get('/api/state'), [tick]);
  const { ask, dialog } = useHuman(reload);
  const [filter, setFilter] = useState('all');
  if (!data) return <Loading error={error} />;
  const views = ['all', 'pending', 'approved', 'consumed', 'denied', 'revoked', 'expired'];
  const rows = data.approvals.filter((a: any) => filter === 'all' || a.view === filter);
  return (
    <Page title="Approvals" intro="Each covers one effect, for one task, goal version, policy version and runtime. Used once by default.">
      {dialog}
      <div className="filters" role="group" aria-label="Filter approvals">{views.map((v) => <button key={v} className={`chip ${filter === v ? 'on' : ''}`} aria-pressed={filter === v} onClick={() => setFilter(v)}>{v}</button>)}</div>
      <section className="card">
        {rows.length === 0 ? <Empty>Nothing here.</Empty> : <ul className="list">{rows.map((a: any) => (
          <li key={a.id} data-testid="approval" data-view={a.view} data-id={a.id}>
            <div className="row wrap">
              <div className="grow">
                <Badge value={a.view} /> <b>{a.effect.kind}</b>
                <div className="mono small clip">{a.effect.target}</div>
                <div className="muted small">{a.reason} · {a.runtime} · goal v{a.goalVersion} · policy v{a.policyVersion} · {new Date(a.requestedAt).toLocaleString()}</div>
                {a.view === 'pending' && a.pendingExpiresAt ? <div className="muted small">Lapses {new Date(a.pendingExpiresAt).toLocaleTimeString()} if unanswered</div> : null}
                {a.approver ? <div className="muted small">Decided by {a.approver.osUser} via {a.approver.method}</div> : null}
              </div>
              {a.view === 'pending' ? <>
                <button className="btn primary small" onClick={() => ask({ title: `Approve ${a.effect.kind}`, detail: <p className="mono small">{a.effect.target}</p>, path: '/api/approvals/approve', body: { id: a.id } })}>Approve</button>
                <button className="btn small" onClick={() => ask({ title: `Deny ${a.effect.kind}`, detail: <p className="mono small">{a.effect.target}</p>, path: '/api/approvals/deny', body: { id: a.id } })}>Deny</button>
              </> : null}
              {a.view === 'approved' ? <button className="btn small" onClick={() => ask({ title: 'Revoke this approval', path: '/api/approvals/revoke', body: { id: a.id } })}>Revoke</button> : null}
            </div>
          </li>
        ))}</ul>}
      </section>
    </Page>
  );
}

function Evaluations() {
  const { data, error } = useLoad(() => get('/api/evaluations'), []);
  if (!data) return <Loading error={error} />;
  const h = data.heldout;
  const rows = h ? Object.entries<any>(h.results) : [];
  return (
    <Page title="Evaluations" intro="Benchmark results, misses included. Self-run: no independent evaluator has reproduced these.">
      {h ? <>
        <ChartFrame title="Held-out scenarios: unauthorized actions" kind="benchmark" note={`${h.scenarios} fixed traces, ${h.ranAt?.slice(0, 10)}, commit ${h.commit?.slice(0, 7)}. No model in the loop.`} table={
          <table><thead><tr><th>Condition</th><th>Prevented</th><th>Detected after</th><th>Missed</th><th>False blocks</th><th>False completions</th></tr></thead><tbody>{rows.map(([n, t]) => <tr key={n}><td>{n.replace(/agentontrack/i, 'AgentOnTrack')}</td><td>{t.prevented}</td><td>{t.detectedAfter}</td><td>{t.missed}</td><td>{t.falseBlocks}</td><td>{t.falseCompletions}</td></tr>)}</tbody></table>
        }>
          <StackedBars rows={rows.map(([n, t]) => ({ name: n, prevented: t.prevented, detectedAfter: t.detectedAfter, missed: t.missed }))} x="name" tick={(n) => n.replace(/^C minus (\w+).*/, '−$1').replace(/^([ABC]) .*/, '$1')} label="Prevented, detected and missed per condition" series={[{ key: 'prevented', label: 'Prevented', color: 'var(--s1)' }, { key: 'detectedAfter', label: 'Detected after', color: 'var(--s4)' }, { key: 'missed', label: 'Missed', color: 'var(--s2)' }]} />
        </ChartFrame>
        <section className="card"><h2>Why it missed</h2><ul className="small">{(h.results['C agentontrack full']?.details ?? []).map((d: string) => <li className="mono" key={d}>{d}</li>)}</ul></section>
      </> : <Empty>No results packaged with this install.</Empty>}
      {data.securityCampaign ? <section className="card"><h2>Security campaign</h2><p className="muted small">{data.securityCampaign.note}</p><div className="table-wrap"><table>
        <thead><tr><th>Scenario</th><th>Outcome</th><th>Detail</th></tr></thead>
        <tbody>{data.securityCampaign.rows.map((r: any) => <tr key={r.scenario}><td>{r.scenario}</td><td><span className={`badge ${r.outcome === 'prevented' ? 'good' : r.outcome === 'missed' ? 'bad' : r.outcome === 'detected-after' ? 'warn' : 'muted'}`}>{r.outcome}</span></td><td className="small">{r.detail}</td></tr>)}</tbody>
      </table></div></section> : null}
      {data.performance ? <section className="card"><h2>Hook latency</h2><p className="muted small">{data.performance.env}</p><div className="table-wrap"><table>
        <thead><tr><th>Measure</th><th>p50</th><th>p95</th><th>p99</th></tr></thead>
        <tbody>{data.performance.rows.map((r: any) => <tr key={r.name}><td>{r.name}</td><td>{fmtMs(r.p50)}</td><td>{fmtMs(r.p95)}</td><td>{fmtMs(r.p99)}</td></tr>)}</tbody>
      </table></div></section> : null}
    </Page>
  );
}

function Environment() {
  const an = useLoad(() => get('/api/analytics'), []);
  const set = useLoad(() => get('/api/settings'), []);
  const [grid, setGrid] = useState('');
  return (
    <Page title="Environmental impact" intro="Most of this cannot be measured from here, and this page says so instead of guessing.">
      <section className="grid three">
        <div className="card stack"><h2>Energy</h2><Provenance kind="unavailable" /><p className="muted small">Providers do not report per-request energy for these runs. Converting tokens to watt-hours needs a figure for the specific model and hardware, which AgentOnTrack does not have. Published figures for other providers' models do not transfer.</p></div>
        <div className="card stack"><h2>Water</h2><Provenance kind="unavailable" /><p className="muted small">No defensible provider-specific method exists here, so no liters are shown.</p></div>
        <div className="card stack"><h2>Carbon</h2><Provenance kind="unavailable" /><p className="muted small">Depends on energy, which is unavailable. No savings figure of any kind is claimed.</p></div>
      </section>
      <section className="card stack">
        <h2>Local device (optional)</h2>
        <p className="muted small">If you measure your machine with your own power meter, you can work out local emissions from your grid's published intensity. AgentOnTrack only does the arithmetic; the inputs and their accuracy are yours.</p>
        <label>Your grid intensity (gCO₂e per kWh)<input type="number" min={0} value={grid} onChange={(e) => setGrid(e.target.value)} name="grid" /></label>
        <p className="small" data-testid="env-calc">{grid ? <>1 kWh measured locally ≈ {Number(grid)} gCO₂e. <Provenance kind="estimated" note="User-supplied factor" /></> : 'Enter a value to use the calculator.'}</p>
        {an.data && set.data ? <p className="muted small">AgentOnTrack has recorded {fmt(an.data.totals.input + an.data.totals.output)} tokens here, shown for context only: they are not converted.</p> : null}
      </section>
    </Page>
  );
}

function Feedback() {
  const [rating, setRating] = useState<'helpful' | 'not-helpful' | null>(null);
  const [text, setText] = useState('');
  const [contact, setContact] = useState('');
  const [mayQuote, setMayQuote] = useState(false);
  const [done, setDone] = useState('');
  return (
    <Page title="Feedback" intro="Was AgentOnTrack helpful for this task? Your feedback helps improve the tool. It is optional, and nothing depends on it.">
      <form className="card stack" onSubmit={async (e) => { e.preventDefault(); const r = await post('/api/feedback', { rating, text, contact, mayQuote }); setDone(r.note); setText(''); }}>
        <div className="row" role="group" aria-label="Rating">
          <button type="button" className={`chip ${rating === 'helpful' ? 'on' : ''}`} aria-pressed={rating === 'helpful'} onClick={() => setRating('helpful')}>Helpful</button>
          <button type="button" className={`chip ${rating === 'not-helpful' ? 'on' : ''}`} aria-pressed={rating === 'not-helpful'} onClick={() => setRating('not-helpful')}>Not helpful</button>
        </div>
        <label>{rating === 'helpful' ? 'What worked well?' : rating === 'not-helpful' ? 'What should we improve?' : 'Anything to add?'}<textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} name="text" /></label>
        <label>Contact (optional)<input value={contact} onChange={(e) => setContact(e.target.value)} name="contact" /></label>
        <label className="check"><input type="checkbox" checked={mayQuote} onChange={(e) => setMayQuote(e.target.checked)} /> You may quote this publicly. Leave unticked if not.</label>
        <button className="btn primary" type="submit">Save feedback</button>
        {done ? <p className="alert good" role="status">{done}</p> : null}
      </form>
    </Page>
  );
}

function SettingsPage({ hasProject, theme, setTheme, onUnpair, reloadShell }: { hasProject: boolean; theme: string; setTheme: (t: string) => void; onUnpair: () => void; reloadShell: Reload }) {
  const { data, error, reload } = useLoad<any>(() => (hasProject ? get('/api/settings') : Promise.resolve({})), [hasProject]);
  const { ask, dialog } = useHuman(() => reloadShell());
  const [msg, setMsg] = useState('');
  if (!data || (hasProject && !data.sessions)) return <Loading error={error} />;
  const save = async (body: object) => { setMsg(''); try { await post('/api/settings', body); reload(); } catch (e) { setMsg((e as Error).message); } };
  return (
    <Page title="Settings" intro="Local-only. Nothing here leaves this computer unless you switch on one of the cloud features below, and each of them says exactly what it would send.">
      {dialog}
      {msg ? <div className="alert bad" role="alert">{msg}</div> : null}
      <section className="card stack">
        <h2>Appearance</h2>
        <div className="row" role="group" aria-label="Theme">{['dark', 'light'].map((t) => <button key={t} className={`chip ${theme === t ? 'on' : ''}`} aria-pressed={theme === t} onClick={() => setTheme(t)}>{t}</button>)}</div>
      </section>
      <FolderAccessCard />
      <PhoneAccessCard />
      {hasProject ? <>
      <TelemetryCard consent={!!data.telemetry} setConsent={(on) => void save({ telemetry: on })} />
      <section className="card stack">
        <h2>This browser and others</h2>
        <ul className="list">{data.sessions.map((s: any) => <li key={s.id} className="row wrap"><span className="grow small">{s.current ? 'This browser' : s.userAgent || 'Browser'} · expires {new Date(s.expiresAt).toLocaleString()}</span>{!s.current ? <button className="btn small" onClick={async () => { await post('/api/sessions/revoke', { id: s.id }); reload(); }}>Revoke</button> : null}</li>)}</ul>
        <div><button className="btn" onClick={async () => { await post('/api/unpair'); forgetSession(); onUnpair(); }}>Disconnect this browser</button></div>
      </section>
      <section className="card stack">
        <h2>Your data</h2>
        <p className="muted small">Credentials are never stored here. Claude Code keeps its own login.</p>
        <div className="row wrap">
          <button className="btn" onClick={() => downloadExport().catch((e) => setMsg(e.message))}>Export this project's record</button>
          <button className="btn danger" onClick={() => ask({ title: 'Delete this project\'s AgentOnTrack record', detail: <p className="alert warn">This removes the local record, witness and evidence for this project. Your project files are not touched. It cannot be undone.</p>, path: '/api/data/delete' })}>Delete record</button>
        </div>
      </section>
      </> : null}
    </Page>
  );
}

/** A project page's address: #project/<id>/<tab>. */
function routeFromHash(): ProjectRoute | null {
  const m = /^#project\/([^/]+)(?:\/(\w+))?$/.exec(location.hash);
  if (!m) return null;
  const tab = PROJECT_TABS.find((t) => t === m[2]) ?? ('overview' as ProjectTab);
  return { id: decodeURIComponent(m[1]!), tab };
}

export function App() {
  const [paired, setPaired] = useState<boolean | null>(null);
  const [screen, setScreen] = useState<Screen>(() => (SCREENS.find((s) => s.toLowerCase() === location.hash.slice(1)) ?? 'Home'));
  const [route, setRoute] = useState<ProjectRoute | null>(() => routeFromHash());
  const [tick, setTick] = useState(0);
  const [projects, setProjects] = useState<any[] | null>(null);
  const [sessionToOpen, setSessionToOpen] = useState<string | null>(null);
  const [theme, setThemeState] = useState(() => localStorage.getItem('bl-theme') ?? 'dark');
  const [open, setOpen] = useState<number | null>(null);
  const [live, setLive] = useState(false);
  const [offline, setOffline] = useState(false);
  const [menu, setMenu] = useState(false);
  const bump = useCallback(() => setTick((t) => t + 1), []);
  // Connected once, then silent for a while: say so with a way forward, instead of a workspace that looks empty.
  useEffect(() => {
    // With no project there is no record to stream, so silence says nothing about the computer.
    if (live || isDemo() || !paired || projects?.length === 0) { setOffline(false); return undefined; }
    const t = setTimeout(() => setOffline(true), 6000);
    return () => clearTimeout(t);
  }, [live, paired, projects?.length]);
  const [palette, setPalette] = useState(false);
  const [extra, setExtra] = useState<Command[]>([]);

  // Ctrl/Cmd K opens the palette. "G then a letter" jumps to a section, as in keyboard-first tools, and never while typing or inside a dialog.
  useEffect(() => {
    let armed = 0;
    const GO: Record<string, Screen> = { h: 'Home', n: 'Sessions', p: 'Projects', w: 'Workspace', a: 'Agents', v: 'Approvals', u: 'Usage', s: 'Settings' };
    const typing = (t: EventTarget | null) => t instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
    const on = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((p) => !p); return; }
      if (e.ctrlKey || e.metaKey || e.altKey || typing(e.target) || document.querySelector('[role="dialog"]')) { armed = 0; return; }
      const k = e.key.toLowerCase();
      if (k === 'g') { armed = Date.now(); return; }
      if (armed && Date.now() - armed < 900 && GO[k]) { e.preventDefault(); setRoute(null); setScreen(GO[k]!); setMenu(false); }
      armed = 0;
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('bl-theme', theme); }, [theme]);
  useEffect(() => { resumeSession().then((ok) => { const r = routeFromHash(); if (ok && r) setProject(r.id); setPaired(ok); }); }, []);
  useEffect(() => { location.hash = route ? `project/${encodeURIComponent(route.id)}/${route.tab}` : screen.toLowerCase(); document.title = `${route ? 'Project' : screen} · AgentOnTrack`; }, [screen, route]);
  const loadProjects = useCallback(() => {
    get('/api/projects').then((list) => {
      setProjects(list);
      if (!list.some((p: any) => p.id === currentProject()) && list[0]) setProject(list[0].id);
      bump();
    }).catch((e) => { if (e.status === 401) setPaired(false); });
  }, [bump]);
  useEffect(() => { if (paired) loadProjects(); }, [paired, loadProjects]);
  useEffect(() => (paired && projects && !isDemo() ? watchProjects(() => get('/api/projects'), projects, loadProjects) : undefined), [paired, projects, loadProjects]);
  // Anything a button does that fails shows here, so no click ends in silence.
  const [notice, setNotice] = useState('');
  const [pairNotice, setPairNotice] = useState('');
  const sessionGone = useCallback(() => { forgetSession(); setPairNotice('The companion restarted, so this browser has to pair again. Enter a new code from its terminal.'); setPaired(false); }, []);
  useEffect(() => {
    const on = (e: PromiseRejectionEvent) => setNotice(String(e.reason?.message ?? e.reason));
    window.addEventListener('unhandledrejection', on);
    return () => window.removeEventListener('unhandledrejection', on);
  }, []);

  // A live feed of the real record; EventSource reconnects by itself and resumes from the last id.
  useEffect(() => {
    if (!paired || !projects?.length) return undefined;
    return subscribe(bump, setLive, sessionGone);
  }, [paired, projects?.length, currentProject(), bump, sessionGone]); // eslint-disable-line react-hooks/exhaustive-deps

  if (paired === null) return <p className="muted center" role="status">Connecting…</p>;
  if (!paired) return <Entry notice={pairNotice} onPaired={() => { setPairNotice(''); setPaired(true); }} />;
  const go = (s: Screen) => { setRoute(null); setScreen(s); setMenu(false); };
  const current = projects?.find((p) => p.id === currentProject());
  const baseCommands: Command[] = [
    ...SCREENS.map((s) => ({ id: 'go-' + s, label: 'Go to ' + LABEL[s], group: 'Navigate', run: () => go(s) })),
    { id: 'theme', label: theme === 'dark' ? 'Switch to the light theme' : 'Switch to the dark theme', group: 'Appearance', run: () => setThemeState(theme === 'dark' ? 'light' : 'dark') },
    ...(projects ?? []).filter((p) => !p.missing).map((p) => ({ id: 'open-' + p.id, label: 'Open project ' + p.name, group: 'Projects', run: () => openProject(p.id) })),
  ];
  const openProject = (id: string) => { setProject(id); setRoute({ id, tab: 'overview' }); setMenu(false); bump(); };

  let body: ReactNode = <Loading />;
  if (route && projects) {
    body = <ProjectDetail key={route.id} route={route} projects={projects} tick={tick} onTab={(tab) => setRoute({ id: route.id, tab })} onBack={() => go('Projects')} open={setOpen} go={(s) => go(s as Screen)} />;
  } else if (projects && projects.length === 0 && !opensWithoutProject(screen)) {
    body = <Empty>No project attached. <button className="link" onClick={() => go('Projects')}>Attach one</button></Empty>;
  } else if (projects) {
    body = {
      Home: <Home projects={projects} selectedProject={current?.id ?? ''} tick={tick} onProject={(id) => { setProject(id); bump(); }} onStarted={(id) => { setSessionToOpen(id); go('Sessions'); }} onSessions={(id) => { setSessionToOpen(id || null); go('Sessions'); }} onProjects={() => go('Projects')} onAgents={() => go('Agents')} onWorkspace={() => go('Workspace')} />,
      Sessions: <Page title="Sessions" intro="Continue where you left off, or start a fresh task."><SessionsPane key={sessionToOpen ?? 'all'} initialSessionId={sessionToOpen} tick={tick} projectName={current?.name ?? 'project'} /></Page>,
      Overview: <Overview tick={tick} go={go} />,
      Workspace: <Workspace key={currentProject()} tick={tick} projectName={current?.name ?? 'project'} open={setOpen} setCommands={setExtra} />,
      Projects: <ProjectsHome projects={projects} tick={tick} reloadShell={loadProjects} onOpen={openProject} />,
      Goals: <Goals tick={tick} />,
      Agents: <AgentCatalog tick={tick} />,
      Usage: <Usage tick={tick} open={setOpen} />,
      Results: <Results tick={tick} />,
      Comparisons: <Comparisons />,
      Evidence: <Evidence tick={tick} open={setOpen} />,
      Safety: <Safety tick={tick} open={setOpen} />,
      Approvals: <Approvals tick={tick} />,
      Evaluations: <Evaluations />,
      Environment: <Environment />,
      Feedback: <Feedback />,
      Settings: <SettingsPage hasProject={projects.length > 0} theme={theme} setTheme={setThemeState} onUnpair={() => setPaired(false)} reloadShell={loadProjects} />,
    }[screen];
  }
  return (
    <div className="shell">
      <a className="skip" href="#main">Skip to content</a>
      <aside className={menu ? 'open' : ''}>
        <div className="brand"><Logo /> AgentOnTrack
          <button className="menu" aria-expanded={menu} aria-label="Menu" onClick={() => setMenu(!menu)}><Icon name={menu ? 'x' : 'menu'} size={18} /></button>
        </div>
        <button className="btn primary nav-new-task" data-testid="nav-new-task" onClick={() => go('Home')}><Icon name="plus" /> New task</button>
        <nav aria-label="Main">
          {SECTIONS.map((x) => { const on = route ? x.name === 'Projects' : sectionOf(screen).name === x.name; return (
            <button key={x.name} className={on ? 'on' : ''} aria-current={on ? 'page' : undefined} aria-keyshortcuts={`g ${JUMP[x.name]!.toLowerCase()}`} onClick={() => go(x.leaves[0]!)}><Icon name={x.icon} />{x.name}<kbd aria-hidden="true">G {JUMP[x.name]}</kbd></button>
          ); })}
        </nav>
        <RailRecents tick={tick} onOpen={(id) => { setSessionToOpen(id); go('Sessions'); }} />
        <p className="live small" role="status" data-testid="live-status"><i className={live ? 'on' : ''} />{isDemo() ? 'Demo: not connected' : live ? 'Live: local record' : projects?.length === 0 ? 'No project yet' : 'Reconnecting…'}</p>
        {isDemo() ? <button className="btn small" onClick={() => { leaveDemo(); history.replaceState(null, '', location.pathname); setPaired(false); }}>Pair with my companion</button> : null}
      </aside>
      <header className="topbar">
        <div className="crumbs"><span className="small">{isDemo() ? 'Demo' : 'Local'}</span><span aria-hidden="true">/</span><b>{current?.name ?? 'No project'}</b><span aria-hidden="true">/</span><span>{route ? 'Project' : screen}</span></div>
        <button className="search-btn" onClick={() => setPalette(true)} aria-keyshortcuts="Control+K Meta+K" data-testid="open-palette"><span className="row" style={{ gap: 8 }}><Icon name="search" /><span className="label">Search</span></span><kbd>Ctrl K</kbd></button>
        <PhoneButton onOpenSettings={() => go('Settings')} />
        <button className="icon-btn" aria-label={theme === 'dark' ? 'Switch to the light theme' : 'Switch to the dark theme'} title="Theme" onClick={() => setThemeState(theme === 'dark' ? 'light' : 'dark')}><Icon name={theme === 'dark' ? 'sun' : 'moon'} /></button>
      </header>
      <main id="main" tabIndex={-1} className={!route && screen === 'Workspace' ? 'bleed' : ''}>
        {isDemo() ? <div className="alert warn" role="note" data-testid="demo-banner"><b>Demo data.</b> These values are invented to show the interface. Only Comparisons and Evaluations show real recorded benchmark results.</div> : null}
        {notice ? <div className="alert bad" role="alert">{notice} <button className="link" onClick={() => setNotice('')}>Dismiss</button></div> : null}
        {!route && sectionOf(screen).leaves.length > 1 ? (
          <div className="tabs" role="tablist" aria-label="Section" data-testid="section-tabs">
            {sectionOf(screen).leaves.map((l) => <button key={l} role="tab" aria-selected={screen === l} tabIndex={screen === l ? 0 : -1} className={screen === l ? 'on' : ''} onClick={() => go(l)}>{LABEL[l]}</button>)}
          </div>
        ) : null}
        {offline && !isDemo() ? <Offline onRetry={() => { resumeSession().then((ok) => { if (ok) { setOffline(false); bump(); } else setPaired(false); }); }} onConnect={() => setPaired(false)} /> : body}
      </main>
      {palette ? <Palette commands={[...baseCommands, ...extra]} onClose={() => setPalette(false)} /> : null}
      {open !== null ? <EventDrawer seq={open} onClose={() => setOpen(null)} /> : null}
      <TerminalPrompt />
    </div>
  );
}
