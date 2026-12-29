import { useMemo, useState, type KeyboardEvent } from 'react';
import { get, isDemo, post, postStart, refinePrompt } from './api';
import { Icon } from './icons';
import { DictationButton } from './dictation';
import { useRefineStep } from './refine';
import { LimitsCard, QueueControl, queueTask, useUsageLimits } from './usage-limits';
import { DEFAULT_LIMITS, LimitFields, limitsBody, type RunLimits } from './limits';
import { mayUseCredits, useDiscovery } from './model-field';
import { useLoad } from './ui';
import { shortTitle, STATUS_INFO, statusOf } from './sessions-model';
import './home.css';

type Project = { id: string; name: string; missing?: boolean; archived?: boolean; goal?: string | null };
type Runtime = { id: string; name: string; installed: boolean; authenticated?: boolean | null; canStart: boolean; reason?: string | null; dollarCap?: boolean; gateKind?: 'hooks' | 'asks' };
type Session = { id: string; title?: string; titleSource?: string; createdAt?: string; runtime?: string; status?: string; updatedAt?: string };
type SessionList = { sessions: Session[] };

/** Examples only: choosing one fills the box. Nothing is sent until the person presses Start. */
const STARTERS = ['Explain how this project is organised', 'Find the cause of the failing test and fix it', 'Review my uncommitted changes and list problems', 'Write tests for the code I changed last'];

/** With no project yet there are no sessions to load, which is not a fault to report. */
export const recentNote = (failed: boolean, projects: number): string => (failed && projects > 0 ? 'Recent sessions are unavailable. Open the workspace to continue.' : 'Your tasks will appear here after you start a session.');

export function Home({
  projects,
  selectedProject,
  tick,
  onProject,
  onStarted,
  onSessions,
  onProjects,
  onAgents,
  onWorkspace,
}: {
  projects: Project[];
  selectedProject: string;
  tick: number;
  onProject: (id: string) => void;
  onStarted: (id: string) => void;
  onSessions: (id: string) => void;
  onProjects: () => void;
  onAgents: () => void;
  onWorkspace: () => void;
}) {
  const runtimes = useLoad<Runtime[]>(() => get('/api/runtimes'), [tick]);
  const discovery = useDiscovery(tick);
  const sessions = useLoad<SessionList>(() => get('/api/agent-sessions?archived=1'), [tick]);
  const [prompt, setPrompt] = useState('');
  const [runtime, setRuntime] = useState('');
  const [model, setModel] = useState('');
  const [mode, setMode] = useState<'standard' | 'read-only'>('standard');
  const [limits, setLimits] = useState<RunLimits>(DEFAULT_LIMITS);
  const [acceptCredits, setAcceptCredits] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [connecting, setConnecting] = useState(false);
  const available = (runtimes.data ?? []).filter((r) => r.canStart);
  // Installed agents that cannot start yet stay visible in the dropdown, disabled, with the reason shown under it: nothing silently disappears.
  const blocked = (runtimes.data ?? []).filter((r) => r.installed && !r.canStart);
  const selectedRuntime = runtime || available[0]?.id || '';
  const selected = (runtimes.data ?? []).find((r) => r.id === selectedRuntime);
  const models = useMemo(() => (discovery.data?.models ?? []).filter((m) => m.agent === selectedRuntime), [discovery.data, selectedRuntime]);
  const needsCredits = mayUseCredits(selectedRuntime, model);
  const validProject = projects.some((p) => p.id === selectedProject && !p.missing);
  const cannotSend = busy || !prompt.trim() || !validProject || !selected?.canStart || isDemo() || (needsCredits && !acceptCredits);
  const recent = (sessions.data?.sessions ?? []).slice(0, 4);
  const noAgent = !runtimes.error && runtimes.data !== null && available.length === 0;
  const needsConnection = (runtimes.data ?? []).find((r) => r.installed && !r.canStart);
  // The note below the form speaks for the first such agent when none can run; every other one is listed with its own button.
  const others = blocked.filter((r) => !noAgent || r.id !== needsConnection?.id);
  /** Only a press away: offered as buttons. The rest have a reason worth reading. */
  const connectable = others.filter((r) => r.authenticated !== false && /^connect/i.test(r.reason ?? ''));
  const stuck = others.filter((r) => !connectable.includes(r));
  // One press is enough when connecting only adds a hook. A weaker gate, or a step in the agent's own config, is explained on the Agents screen first.
  const connect = async (r: Runtime) => {
    if (r.gateKind === 'asks' || r.id === 'hermes') { onAgents(); return; }
    setConnecting(true); setError('');
    try { await post(`/api/agents/${r.id}/connect`); runtimes.reload(); } catch (e) { setError(`Could not connect ${r.name}: ${e instanceof Error ? e.message : 'try the Agents screen'}`); } finally { setConnecting(false); }
  };
  const usage = useUsageLimits(tick);
  const cannotQueue = busy || !prompt.trim() || !validProject || isDemo();
  const start = async (text: string) => {
    if (cannotSend) return false;
    if (text.trimStart().startsWith('-')) { setError('A prompt cannot begin with a hyphen.'); return false; }
    setBusy(true); setError('');
    try {
      const r = await postStart<{ sessionId: string }>('/api/agent-sessions', {
        runtime: selectedRuntime,
        prompt: text.trim(),
        ...(model ? { model } : {}),
        policy: mode,
        ...limitsBody(limits, !!selected?.dollarCap),
        acceptUsageCredits: needsCredits && acceptCredits,
      });
      setPrompt(''); setAcceptCredits(false);
      onStarted(r.sessionId);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The session could not start.');
      return false;
    } finally { setBusy(false); }
    return true;
  };
  const queue = async (text: string) => {
    if (cannotQueue) return false;
    if (text.trimStart().startsWith('-')) { setError('A prompt cannot begin with a hyphen.'); return false; }
    setBusy(true); setError('');
    try {
      await queueTask(selectedProject, { runtime: selectedRuntime, prompt: text.trim(), policy: mode, autoStart: !!usage.view?.autoStart });
      setPrompt('');
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The task could not be queued.');
      return false;
    } finally { setBusy(false); }
  };
  const step = useRefineStep({ text: prompt, runtime: selectedRuntime, refine: refinePrompt, actions: { start: { verb: 'Start', send: start }, queue: { verb: 'Queue', send: queue } } });
  const send = () => { if (!cannotSend) void step.submit('start'); };
  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); send(); }
  };
  return (
    <div className="aot-home" data-testid="home-screen">
      <div className="aot-home-center">
        <div className="aot-home-mark" aria-hidden="true"><Icon name="target" size={28} /></div>
        <h1>What are you working on?</h1>
        <p className="aot-home-intro">One project. Your choice of agents. Every important action stays under your control.</p>
        <ol className="aot-home-steps" data-testid="home-steps"><li><b>1</b> Pick a project and an agent</li><li><b>2</b> Describe the task</li><li><b>3</b> Press Start. You approve anything risky</li></ol>

        {projects.length === 0 ? (
          <section className="aot-home-empty">
            <h2>Start with a project</h2>
            <p>Connect a folder or create a project to give your agents a place to work.</p>
            <button className="btn primary" onClick={onProjects}>Add a project</button>
          </section>
        ) : (
          <form className="aot-home-composer" aria-label="Start an AI agent task" data-testid="home-composer" onSubmit={(e) => { e.preventDefault(); send(); }}>
            <label className="sr-only" htmlFor="aot-home-prompt">What should your agent do?</label>
            <textarea id="aot-home-prompt" name="home-prompt" rows={4} value={prompt} onChange={(e) => setPrompt(e.target.value)} onKeyDown={key} placeholder="Ask your agent to build, fix, research, or review something…" />
            {step.panel}
            {error ? <p className="alert bad" role="alert">{error}</p> : null}
            <div className="aot-home-tools">
              <label className="aot-home-picker">Project
                <select value={selectedProject} onChange={(e) => onProject(e.target.value)} name="home-project" aria-label="Choose project">
                  {projects.filter((p) => !p.missing && !p.archived).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
              <label className="aot-home-picker">Agent
                <select value={selectedRuntime} onChange={(e) => { setRuntime(e.target.value); setModel(''); setAcceptCredits(false); }} name="home-agent" aria-label="Choose agent">
                  {available.length === 0 ? <option value="">{isDemo() ? 'Claude Code' : runtimes.data === null && !runtimes.error ? 'Checking agents…' : 'No agent ready'}</option> : null}
                  {available.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  {blocked.map((r) => <option key={r.id} value={r.id} disabled>{r.name} (cannot run yet)</option>)}
                </select>
              </label>
              <label className="aot-home-picker">Model
                <select value={model} onChange={(e) => { setModel(e.target.value); setAcceptCredits(false); }} name="home-model" aria-label="Choose model">
                  <option value="">Auto</option>
                  {models.map((m) => <option key={m.id} value={m.id}>{m.id}{m.entitlement === 'worked' ? ' · tested' : ' · availability unverified'}</option>)}
                </select>
              </label>
              <button type="submit" className="btn primary aot-home-send" disabled={cannotSend || step.pending} data-testid="home-start">{busy ? 'Starting…' : 'Start'} <Icon name="play" size={14} /></button>
            </div>
            <QueueControl view={usage.view} runtime={selectedRuntime} disabled={cannotQueue || step.pending} onQueue={() => void step.submit('queue')} />
            {needsCredits ? <label className="aot-home-credits"><input type="checkbox" checked={acceptCredits} onChange={(e) => setAcceptCredits(e.target.checked)} /> This model may charge additional usage credits. I agree for this run only.</label> : null}
            <details className="aot-home-more">
              <summary>More options</summary>
              <div className="aot-home-options">
                <label>Task permissions
                  <select value={mode} onChange={(e) => setMode(e.target.value as 'standard' | 'read-only')} name="home-mode">
                    <option value="standard">Allow work within approved goal</option>
                    <option value="read-only">Read-only planning</option>
                  </select>
                </label>
                <LimitFields value={limits} onChange={setLimits} dollarCap={!!selected?.dollarCap} name="home" />
              </div>
            </details>
            {stuck.length > 0 && !isDemo() ? <ul className="aot-home-blocked muted small" data-testid="home-blocked-agents">
              {stuck.map((r) => <li key={r.id}><b>{r.name}</b> is installed but cannot run yet{r.reason ? `: ${r.reason}` : '.'}{' '}
                <button type="button" className="link" onClick={onAgents}>Details</button></li>)}
            </ul> : null}
            {noAgent && !isDemo() ? <div className="aot-home-noagent" role="status" data-testid="home-no-agent">
              {needsConnection && needsConnection.authenticated === false ? (
                <><strong>{needsConnection.name} is installed but not signed in.</strong> Sign in with {needsConnection.name}&apos;s own login in a terminal (AgentOnTrack never asks for or stores your password), then <button type="button" className="link" onClick={() => runtimes.reload()}>check again</button>.</>
              ) : needsConnection && needsConnection.reason && !/connect/i.test(needsConnection.reason) ? (
                <><strong>{needsConnection.name} is installed and signed in, but cannot run yet.</strong> {needsConnection.reason}</>
              ) : needsConnection ? (
                <><strong>{needsConnection.name} is installed but not connected to this project.</strong>{' '}
                  <button type="button" className="btn small primary" disabled={connecting} data-testid="home-connect" onClick={() => void connect(needsConnection)}>{connecting ? 'Connecting…' : `Connect ${needsConnection.name} to this project`}</button>{' '}
                  <button type="button" className="link" onClick={onAgents}>Details</button>. {needsConnection.gateKind === 'asks' || needsConnection.id === 'hermes' ? 'It uses the sign-in you already have.' : 'Connecting adds AgentOnTrack\'s hook to this project and nothing else; it uses the sign-in you already have.'}</>
              ) : (
                <>No supported coding agent was found that can run here. <button type="button" className="link" onClick={onAgents}>Open Agents</button> to check installation and official setup steps. A ChatGPT desktop installation alone does not guarantee a runnable Codex CLI is available.</>
              )}
            </div> : null}
            {connectable.length > 0 && !isDemo() ? <div className="aot-home-connect small" data-testid="home-connectable">
              <span className="muted">Also on this computer. Connect to this project:</span>
              {connectable.map((r) => <button key={r.id} type="button" className="btn small" disabled={connecting} aria-label={`Connect ${r.name}`} data-testid={`home-connect-${r.id}`} onClick={() => void connect(r)}>{r.name}</button>)}
              <button type="button" className="link" onClick={onAgents}>About each agent</button>
            </div> : null}
            {selected && selected.canStart && !isDemo() ? <p className="aot-home-state" data-testid="home-agent-state">{selected.name}: installed · {selected.authenticated === true ? 'signed in' : 'sign-in not checked'} · connected to this project · ready to run</p> : null}
            <div className="aot-home-hint">
              <span>{isDemo() ? 'Demo mode cannot start real agents.' : runtimes.data === null && !runtimes.error ? 'Checking which agents are ready on this computer…' : !selected?.canStart ? 'Connect an agent to start.' : !validProject ? 'Choose an available project.' : 'Ctrl or Cmd + Enter to start. Consequential actions require approval.'}</span>
              <div className="aot-home-mic"><DictationButton onText={(text) => { step.markVoiced(); setPrompt((p) => p + (p && !/\s$/.test(p) ? ' ' : '') + text); }} /></div>
            </div>
          </form>
        )}

        {projects.length > 0 ? <div className="aot-home-starters" aria-label="Example prompts" data-testid="home-starters">
          {STARTERS.map((s) => <button key={s} type="button" onClick={() => { step.clearVoiced(); setPrompt(s); }}>{s}</button>)}
        </div> : null}

        <LimitsCard view={usage.view} error={usage.error} />

        <div className="aot-home-quick" aria-label="Quick actions">
          {recent[0] ? <button onClick={() => onSessions(recent[0]!.id)} data-testid="home-continue"><Icon name="play" size={15} /> Continue last session</button> : null}
          <button onClick={onProjects}><Icon name="folder" size={15} /> My projects</button>
          <button onClick={onWorkspace}><Icon name="terminal" size={15} /> Open workspace</button>
          <button onClick={onAgents}><Icon name="bot" size={15} /> Connect an agent</button>
        </div>

        <section className="aot-home-recents" aria-label="Recent sessions">
          <div className="aot-home-recents-head">
            <h2>Recent sessions</h2>
            <button className="link" onClick={() => onSessions('')}>View all</button>
          </div>
          {recent.length > 0 ? <ul>{recent.map((s) => (
            <li key={s.id}>
              <button onClick={() => onSessions(s.id)}>
                <Icon name="message" size={15} />
                <span>{shortTitle(s)}</span>
                <small>{s.status ? STATUS_INFO[statusOf({ status: s.status })].label : 'Recorded'}</small>
              </button>
            </li>
          ))}</ul> : <p className="muted small">{recentNote(!!sessions.error, projects.length)}</p>}
        </section>
      </div>
    </div>
  );
}
