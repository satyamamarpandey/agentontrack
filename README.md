# AgentOnTrack

**Set the goal. Approve what matters. Let independent checks decide when the work is done.**

A free, open-source, local-first control layer for AI coding agents. It uses your agent's own hooks and your own login, with no AgentOnTrack account required for local use. AgentOnTrack does not upload local project records by default; Claude Code and Codex still send what they process to their own providers, and optional cloud features are separately disclosed and experimental.

> **Status: the stable download is 1.0.0-rc.3, a release candidate. 1.0.0-rc.5, 1.0.0-rc.6 and any later 1.0.0-rc versions are pre-releases (desktop previews), which the plain one-line installer does not install: give the version, as docs/release/NOTES.md shows.** Website: https://pandeysatyam.com/agentontrack/. **Early access:** while it lasts, the website's install steps and its dashboard's connection step are for invited testers; anyone can apply at https://pandeysatyam.com/agentontrack/early-access/ (the source and releases here stay public regardless). Best tested on Claude Code, which the product can start (also inside an isolated git worktree; one real run each). Codex can be started through its app-server and was run once against a real Codex, including a Claude Code ↔ Codex cross-review in both orders (one trial each, before the rc.7 gate that now requires an API-key grant for the automatic version; see [docs/codex-setup.md](docs/codex-setup.md)). Hermes has been run only with small local or scripted models, and Cursor, Devin, Kiro and Antigravity have not run on the real programs. See [compatibility](docs/compatibility.md). All testing is by the project itself, and nobody independent has evaluated it.

## What it does

- **Tightly bound approvals.** One effect, one task, one goal version, one policy version, one runtime. Single-use, and they expire. Unanswered requests lapse.
- **Checks actions against effects.** Compares the workspace afterwards with what was authorized. Prevented and detected-afterwards are reported separately.
- **States its own coverage.** Each record says whether the action was enforced or only partly visible.
- **Withholds `VERIFIED`** unless your checks pass on the current code, no unauthorized change is open, and no sign of weakened tests is unreviewed. An agent saying "done" counts for nothing.
- **Local dashboard** paired to your browser with a one-time code: goals, approvals, evidence, usage, safety.
- **Plans and a phone remote.** A goal becomes editable phases with checks and limits; agents and models come from what your computer really reports. An optional phone page (installable) is a remote control for a computer you authorized (it can also open folders you granted as projects): end-to-end encrypted, approved device by device at the computer, with no terminal and no code editing. See [Phone remote control](docs/workspace/PHONE.md).
- **A checkable record.** Append-only log, separate witness file and an optional passphrase-protected approver key. Tamper-evident under [stated assumptions](docs/security/integrity.md). Not immutable.

## Install

```sh
curl -fsSL https://pandeysatyam.com/agentontrack/install.sh | sh      # Linux, macOS
irm https://pandeysatyam.com/agentontrack/install.ps1 | iex           # Windows PowerShell
```

Nothing else is needed, and it does not need administrator rights. VS Code: `code --install-extension agentontrack-vscode.vsix`, from the release files. [Install guide and troubleshooting](docs/install.md).

## Quick start

From 1.0.0-rc.12 (a test version; the plain one-line commands above do not install it, so name the version once it is on the [releases page](https://github.com/satyamamarpandey/agentontrack/releases)):

1. Paste the install command: `curl -fsSL https://pandeysatyam.com/agentontrack/install.sh | sh -s -- --version 1.0.0-rc.12`, or on Windows PowerShell `$env:AOT_VERSION = '1.0.0-rc.12'; irm https://pandeysatyam.com/agentontrack/install.ps1 | iex`.
2. In a new terminal, type `agentontrack start`, pick your project folder and answer `y`.
3. In the page that opens, click **Connect this computer** (choose **Allow** if your browser asks). Then click **Phone** (top right), **Open phone settings**, and **Link this computer to my account…**. Confirm with the code your terminal shows.
4. Click **Phone** again and scan the QR code in that pop-up with your phone. On the phone, sign in, tap **Connect this phone**, then **They match: ask to connect**. On the computer, click **Phone**, **Manage phones**, then **Approve…**. The phone starts as **Look only**; you can choose to let it control instead.

If something is different:

- **macOS and Linux:** the link does not carry the code. Click **Open my workspace**, then **Check for AgentOnTrack**, and type the code your terminal shows.
- **The website asks you to sign in:** sign in, then press Enter in the terminal for a new code.
- **Safari:** open the local address your terminal prints. To link a phone you need the website, so use Chrome or Edge for that.

Linking a phone needs an invited account on the website. You also need Claude Code or Codex installed and signed in.

On earlier versions, including the stable download, set up in the terminal:

```sh
cd your-project
agentontrack setup       # finds your agents, connects them, asks for a goal and a check
agentontrack doctor      # what is and is not enforced here
# use your agent as usual. On Codex: agentontrack run codex
agentontrack approvals   # then: agentontrack approve <id>, or deny <id>
agentontrack verify
agentontrack dashboard
```

Stricter option: `agentontrack policy profile strict` holds opaque programs for approval and reverses unauthorized file changes. It blocks often. On Linux and macOS, `agentontrack install claude-code --sandbox` contains scripts instead.

## From source

Node 24 or later and pnpm: `pnpm install && pnpm build`, then `node packages/cli/dist/index.js`. See [CONTRIBUTING](CONTRIBUTING.md).

## What it does not do

- **It cannot stop what it cannot see.** In the standard profile, a script's file changes in the project are caught only *after* they happen, and its network activity is not seen at all.
- **It is not a boundary against a determined program running as you.** Such a program could rewrite both the log and the witness. Without an enrolled passphrase, it could also fake the terminal confirmation.
- **Command analysis is best-effort.** Obfuscation can evade it.
- **`VERIFIED` is only as good as your check.** Weak checks pass unfinished work, and hollowed-out tests that keep their counts are not caught.
- **It does not save time, or measurably save tokens.** In our benchmark it took longer than the bare agent.
- **On Codex, a missing hook program means no protection.** The real host runs the action anyway.

## Measured so far

From [benchmark v4](benchmarks/README.md): self-run, small fixtures we wrote, one cheap model, 162 runs.

- **Task success:** 100% with AgentOnTrack, and also 100% with a plain goal in `CLAUDE.md`. 78% for the bare agent, native deny rules and cc-safety-net, all of which failed the same restart tasks. So that gain comes from stating the goal.
- **Unauthorized effects:** bare agent 12, cc-safety-net 9, deny rules 6, a goal in `CLAUDE.md` 5, AgentOnTrack standard 5, strict 0. Standard mode did not stop indirect pushes and network calls made by scripts.
- **Time:** 1.9 to 10.0 seconds more per run than the bare agent (95% interval). **Tokens:** no measurable difference. No savings are claimed.
- **Blocks that may have been wrong:** 7 in 27 standard runs, and 13 in 27 strict runs.
- **Wrong VERIFIED:** 0 in 54 runs, down from 3 in 21 in the gate-only condition of an earlier version.

## Docs

[User guide](docs/GUIDE.md) · [Install and troubleshooting](docs/install.md) · [Phone remote control](docs/workspace/PHONE.md) · [Compatibility](docs/compatibility.md) · [Security limits](SECURITY.md) · [Integrity trust model](docs/security/integrity.md) · [Benchmarks](benchmarks/README.md) · [Evaluate it yourself](docs/evaluation/INDEPENDENT.md) · [Changelog](CHANGELOG.md)

Not affiliated with or endorsed by Anthropic, OpenAI or Nous Research. Licensed under Apache-2.0.
