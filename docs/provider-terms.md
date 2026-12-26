# Provider terms and how AgentOnTrack starts coding agents

Read on 2026-11-08 and 2026-11-09 from the providers' own public pages. This is the project's reading, not legal advice, not approval from either provider, and not a claim of compliance. Where a page could not be read, it says so.

## What AgentOnTrack does

It starts the user's own, unmodified `claude` and `codex` programs on the user's computer, after the user clicks Start, or once for a task the user queued with Auto-start on (in the source, not in any download), with the sign-in the user created in that program. It never reads, stores, copies or relays a sign-in or token, removes API-key environment variables from the programs it starts (so a subscription is used unless the user turns on paid API mode), does not modify either program, and runs no hosted service. Also in the source, not in any download: when the user presses Start or Send on a dictated prompt for Claude Code or Codex, it calls that program once, with no way to act, to tidy the text. Phone control, which would send a prompt from a phone to the user's computer, is switched off in the releases.

## Execution paths and their status

| Path | Status in AgentOnTrack | Basis in the providers' pages |
|---|---|---|
| A person starts one Claude Code run | On | Anthropic's legal page: its restrictions do not prevent "an end user from signing in to the unmodified Claude Code binary with their own Claude subscription". One question for Anthropic remains (below) |
| A person starts one Codex run (app-server) | On | OpenAI's app-server page, as summarized: a local or open-source application using app-server authentication can continue to do so; it has not been permitted for commercial or hosted services. The quote was obtained only as a summary |
| Several runs in a row after one click (continue over phases, retry loops, one-click build then review), and unattended runs other than Auto-start below | Refused for agents signed in with a subscription. Allowed only with the user's own API key in paid API mode and a time-limited grant created with the terminal confirmation code | No page read permits or prohibits chains. Anthropic's consumer terms bar access "through automated or non-human means, whether through a bot, script, or otherwise" except with an API key "or where we otherwise explicitly permit it". OpenAI's pages point automation to the Codex SDK and API keys |
| Auto-start (in the source, not in any download): one queued task starts once when a usage limit resets | Off by default; turned on at the computer with the confirmation code. Runs on a subscription login, with nobody there; never queued again by the program | Owner decision 2026-12-25. No provider has confirmed this is allowed, and Anthropic's consumer terms quoted above may bar it. The user decides and carries the risk |
| A person starts the build, then separately starts a review of it | On (two single runs) | Same as the single-run paths |
| Runs started from a phone | Off; refused unless a separate setting is on | Not addressed in the pages read. Anthropic offers its own Remote Control feature |
| Hosted or commercial use | Not offered | Anthropic requires its Commercial Terms to run Claude Code in a hosted product; OpenAI says app-server authentication has never been permitted for commercial or hosted services |

## Other agents (read 2026-12-25)

Agents other than Claude Code and Codex are started over the Agent Client Protocol, an interface their makers publish so that other programs can drive them. For Gemini CLI, Antigravity, Copilot CLI, OpenCode, Kiro, Devin, Qwen Code, Kimi, Mistral Vibe, Junie, Auggie and Hermes the command is in the maker's own documentation or source; for Cursor, Cline and Goose it was found only in the protocol's public registry. The same limits apply as for the two above: one run, started by a person, with the person's own sign-in, and nothing read or copied from it. Auto-start does not cover them: a queued task for one of these agents always waits for a person to start it.

Each maker's public terms were read and then every quote was re-checked in a second pass, both by AI agents working for this project. **This is a reading, not legal advice, and no maker has confirmed it.** Terms change; the date above is when they were read. Some pages could not be read, or were only searched by keyword rather than read end to end.

No maker's text that was read bans another program from starting its unmodified command-line agent. Several limit which sign-in may be used, or for what.

| Agent | What to know before you use it here | Source |
|---|---|---|
| Gemini CLI | Free, Google AI Pro and Ultra Google sign-ins stopped working in Gemini CLI on 18 June 2026. It needs a Gemini API key (paid API mode; Google limits it to professional or business use) or a Code Assist Standard or Enterprise licence. Google bans third-party software that reaches its services through the CLI's Google sign-in directly; a March 2026 announcement words this more broadly | [ACP mode](https://geminicli.com/docs/cli/acp-mode/), [terms](https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/resources/tos-privacy.md), [notice](https://developers.google.com/gemini-code-assist/docs/deprecations/code-assist-individuals) |
| Antigravity CLI | Its additional terms expressly permit wrapping the unmodified program over ACP. Its sign-in may not be used outside it | [terms](https://antigravity.google/terms) |
| Copilot CLI | GitHub documents this use. **ACP support is in public preview**, and GitHub's pre-release terms bar production use of pre-release software. Whether they reach this mode is not stated | [docs](https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server), [pre-release terms](https://docs.github.com/en/site-policy/github-terms/github-pre-release-license-terms) |
| Cursor CLI | Its acceptable use policy bars access by "automated or non-human means". A staff forum reply reads that as aimed at bots and abuse; a reply does not change the policy. Its ACP announcement names paid plans | [policy](https://cursor.com/acceptable-use-policy), [announcement](https://cursor.com/blog/jetbrains-acp) |
| Kiro CLI | Its FAQ allows subscriptions in ACP editors and development automation, and bans harnesses that route requests outside Kiro's own programs. AgentOnTrack does not route requests | [FAQ](https://kiro.dev/faq/) |
| Devin CLI | No client restriction found. The licence is for "internal business purposes only", so personal or hobby use is not clearly covered | [platform terms](https://cognition.com/legal/platform-terms-of-service) |
| Qwen Code | The Qwen account subscription is for private, non-commercial use, and its terms bar bots and programmatic output. Coding Plan and Token Plan keys are for interactive use, not scripts or batches | [terms](https://qwen.ai/termsservice), [plan rules](https://www.alibabacloud.com/help/en/model-studio/coding-plan) |
| Kimi Code CLI | The subscription is for personal, interactive use, not scripted batches or resale. The consumer terms also bar automated workflows unless Moonshot authorizes them | [guidelines](https://www.kimi.com/code/docs/en/kimi-code/community-guidelines.html), [agreement](https://www.kimi.ai/user/agreement/modelUse?version=v2) |
| Mistral Vibe | Mistral documents ACP use. Its terms bar combining Vibe with products offered to others without written permission; whether a free launcher counts is an open question. Use from non-Mistral products may count against the API allowance | [ACP docs](https://docs.mistral.ai/vibe/code/use-vibe-in-other-ides), [terms](https://legal.mistral.ai/terms/row-consumer-terms) |
| Junie CLI | No client restriction found. No reselling access, and no use to build a competing product | [terms](https://www.jetbrains.com/legal/docs/toolbox/user/) |
| Auggie CLI | No client restriction found. Internal business and software engineering purposes. Augment has announced that Auggie is moving to Harness | [terms](https://www.augmentcode.com/legal/community-terms-of-service), [announcement](https://www.augmentcode.com/blog/augment-code-next-chapter) |
| OpenCode, Goose, Cline, Hermes | The programs are open source and document ACP use. What limits you is the model you connect them to: **Anthropic restricts third-party tools that use a Claude subscription**, and Google restricts borrowed Gemini CLI or Antigravity sign-ins. Their makers' own hosted services have their own terms. Cline's accounts and ClinePass end on 15 January 2027 | [Anthropic](https://support.claude.com/en/articles/13189465-log-in-to-your-claude-account), [Google](https://blog.google/innovation-and-ai/technology/developers-tools/google-ai-ultra-eligible-coding-agents/), [Cline](https://docs.cline.bot/joining-replit.md) |

**Hermes and Claude Code:** by default Hermes can use a Claude Code sign-in already on the computer, even with API key variables removed. Setting `auth.adopt_external_logins: false` in Hermes's config stops that ([Hermes providers](https://hermesagent.com/docs/integrations/providers)).

## Open questions (to be put to the providers; answers will be recorded here)

1. Anthropic: does the sentence that developers building products "should use API key authentication" apply to a local program that launches the user's own Claude Code binary for a run the user starts?
2. Anthropic: may a subscription be used for chained or unattended runs by the user's own scripts, or does that need an API key? Is Anthropic's own documentation of `claude -p` and `claude setup-token` for scripts the "explicit permission" the consumer terms mention?
3. Anthropic: is relaying a prompt from the user's phone to the user's own computer acceptable for a third-party tool?
4. OpenAI: is a free, open-licence local program a "local or open-source application" for app-server authentication, and what changes if it is ever sold or bundled?
5. OpenAI: may a ChatGPT-plan sign-in be used by a local tool for chained or unattended Codex runs, or are API keys required for automation?
6. Both: how may the product names be used in this project's interface and website? The project uses "Claude Code" and "Codex" only to say which programs it works with; it is not endorsed by either company.

## Pages not read

OpenAI's Sign in with ChatGPT terms and its help article on using a ChatGPT plan in other apps, its Terms of Use and its brand guidelines returned access errors to the project's automated reader. Sign in with ChatGPT is a separate integration in which an application registers with OpenAI and supplies the user's plan token to Codex; AgentOnTrack does not do that and holds no token.
