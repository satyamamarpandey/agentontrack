/**
 * Agents AgentOnTrack can start and talk to over the Agent Client Protocol (ACP): JSON-RPC over the agent's own stdin and stdout.
 * One transport for all of them (acp.ts), so an agent is a row here and not a new driver. Commands were read on 2026-12-25 from the source
 * named in `source`: the maker's own documentation, or the public ACP registry where the maker's page could not be read.
 * A row says how to start an agent. It never says the agent was tested: that is benchmarks/results/acp-certification.json.
 */
export interface AcpAgent {
  id: string;
  name: string;
  maker: string;
  /** Programs tried in order. The first one found on this computer is used. */
  bins: string[];
  args: string[];
  versionArgs: string[];
  /** What a person types to sign in, with the agent's own login. AgentOnTrack never signs in for them. */
  signIn: string;
  /** Set for this agent's process only, to keep it asking before it acts. */
  env?: Record<string, string>;
  source: { kind: 'maker' | 'registry' | 'own'; url: string };
  site: string;
}

const maker = (url: string) => ({ kind: 'maker' as const, url });
const registry = (id: string) => ({ kind: 'registry' as const, url: `https://github.com/agentclientprotocol/registry/tree/main/${id}` });

const LIST: AcpAgent[] = [
  { id: 'gemini', name: 'Gemini CLI', maker: 'Google', bins: ['gemini'], args: ['--acp'], versionArgs: ['--version'], signIn: 'gemini', source: maker('https://geminicli.com/docs/cli/acp-mode/'), site: 'https://geminicli.com/docs/get-started/installation/' },
  { id: 'antigravity', name: 'Antigravity CLI', maker: 'Google', bins: ['agy'], args: ['acp'], versionArgs: ['--version'], signIn: 'agy acp --login', source: maker('https://antigravity.google/docs/ide/extensions/acp'), site: 'https://antigravity.google/docs/install/' },
  { id: 'copilot', name: 'GitHub Copilot CLI', maker: 'GitHub', bins: ['copilot'], args: ['--acp', '--stdio'], versionArgs: ['version'], signIn: 'copilot login', source: maker('https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server'), site: 'https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli' },
  { id: 'cursor', name: 'Cursor CLI', maker: 'Anysphere', bins: ['cursor-agent', 'agent'], args: ['acp'], versionArgs: ['--version'], signIn: 'cursor-agent login', source: registry('cursor'), site: 'https://cursor.com/download' },
  { id: 'opencode', name: 'OpenCode', maker: 'OpenCode', bins: ['opencode'], args: ['acp'], versionArgs: ['--version'], signIn: 'opencode auth login', source: maker('https://opencode.ai/docs/cli/acp/'), site: 'https://opencode.ai/' },
  { id: 'cline', name: 'Cline CLI', maker: 'Cline', bins: ['cline'], args: ['--acp'], versionArgs: ['--version'], signIn: 'cline auth', source: registry('cline'), site: 'https://docs.cline.bot/' },
  { id: 'kiro', name: 'Kiro CLI', maker: 'Amazon', bins: ['kiro-cli'], args: ['acp'], versionArgs: ['--version'], signIn: 'kiro-cli login', source: maker('https://kiro.dev/docs/cli/acp/'), site: 'https://kiro.dev/' },
  { id: 'devin', name: 'Devin CLI', maker: 'Cognition', bins: ['devin'], args: ['acp'], versionArgs: ['version'], signIn: 'devin auth login', source: maker('https://docs.devin.ai/cli/reference/commands.md'), site: 'https://docs.devin.ai/cli' },
  { id: 'qwen', name: 'Qwen Code', maker: 'Alibaba', bins: ['qwen'], args: ['--acp'], versionArgs: ['--version'], signIn: 'qwen', source: maker('https://qwenlm.github.io/qwen-code-docs/en/users/integration-zed/'), site: 'https://qwenlm.github.io/qwen-code-docs/' },
  { id: 'kimi', name: 'Kimi Code CLI', maker: 'Moonshot AI', bins: ['kimi'], args: ['acp'], versionArgs: ['--version'], signIn: 'kimi login', source: maker('https://moonshotai.github.io/kimi-code/en/reference/kimi-acp.html'), site: 'https://moonshotai.github.io/kimi-code/' },
  { id: 'vibe', name: 'Mistral Vibe', maker: 'Mistral AI', bins: ['vibe-acp'], args: [], versionArgs: ['--version'], signIn: 'vibe --setup', source: maker('https://docs.mistral.ai/vibe/code/use-vibe-in-other-ides'), site: 'https://docs.mistral.ai/vibe/code/cli' },
  { id: 'goose', name: 'Goose', maker: 'Block', bins: ['goose'], args: ['acp'], versionArgs: ['--version'], signIn: 'goose configure', env: { GOOSE_MODE: 'approve' }, source: registry('goose'), site: 'https://github.com/block/goose' },
  { id: 'hermes', name: 'Hermes', maker: 'Nous Research', bins: ['hermes'], args: ['acp'], versionArgs: ['--version'], signIn: 'hermes setup', source: maker('https://github.com/NousResearch/hermes-agent/tree/main/acp_adapter'), site: 'https://hermes-agent.nousresearch.com/docs/getting-started/installation' },
  { id: 'junie', name: 'Junie CLI', maker: 'JetBrains', bins: ['junie'], args: ['--acp', 'true'], versionArgs: ['--version'], signIn: 'junie', source: maker('https://junie.jetbrains.com/docs/junie-cli-acp.html'), site: 'https://junie.jetbrains.com/docs/' },
  { id: 'auggie', name: 'Auggie CLI', maker: 'Augment Code', bins: ['auggie'], args: ['--acp'], versionArgs: ['--version'], signIn: 'auggie auth login', source: maker('https://docs.augmentcode.com/cli/acp'), site: 'https://docs.augmentcode.com/cli/' },
];

export const ACP_AGENTS: Record<string, AcpAgent> = Object.fromEntries(LIST.map((a) => [a.id, a]));
export const isAcpAgent = (id: string | undefined): boolean => !!id && Object.hasOwn(ACP_AGENTS, id);

/** An agent a person added themselves: any program that speaks the protocol. */
export interface OwnAgent { id: string; name: string; command: string[] }
export const isOwnAgent = (id: string): boolean => isAcpAgent(id) && ACP_AGENTS[id]!.source.kind === 'own';
/** Replaces the person's own agents. A built-in agent can never be replaced this way: their ids all start with "own-". */
export function setOwnAgents(list: OwnAgent[]): void {
  for (const id of Object.keys(ACP_AGENTS)) if (isOwnAgent(id)) delete ACP_AGENTS[id];
  for (const a of list) if (/^own-[a-z0-9-]{1,24}$/.test(a.id) && a.command.length) ACP_AGENTS[a.id] = { id: a.id, name: a.name, maker: 'Added by you', bins: [a.command[0]!], args: a.command.slice(1), versionArgs: [], signIn: '', source: { kind: 'own', url: '' }, site: '' };
}

/** Whether AgentOnTrack has a way to start this agent. That is not being installed, connected or tested. */
export const isStartable = (id: string): boolean => id === 'claude-code' || id === 'codex' || isAcpAgent(id);
export const agentName = (id: string): string => (id === 'claude-code' ? 'Claude Code' : id === 'codex' ? 'Codex' : Object.hasOwn(ACP_AGENTS, id) ? ACP_AGENTS[id]!.name : id);

/** Key variables of any provider are dropped: an agent that finds one may switch from the person's plan to metered billing. */
export function dropKeyVars(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !/(_API_KEY|_AUTH_TOKEN|_API_TOKEN)$/i.test(k)));
}
