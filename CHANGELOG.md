# Changelog

## 1.0.0-rc.12 (pre-release): one command to start

- **The Windows installer failed in a normal PowerShell window** with `no build for .`, for rc.11 and earlier. Nothing was installed. It now reads the processor type from the system settings, and it works in the same window.
- **`agentontrack start`** is the one command after installing. The first time it asks for your projects folder and shows what it will change before you agree. It then runs the dashboard and opens the website with a one-time pairing code, which is removed from the address bar at once. It runs only in a terminal; agents are refused it.
- **Phone set-up is simpler.** The phone pop-up shows a full link and a QR code. Linking takes one terminal code, and the password is not shown. Approving a phone asks "What may this phone do?", with "Look only" already chosen. A look-only phone is told why it cannot start tasks and how to change that at the computer.
- **Windows security fix (rc.11 and earlier are affected).** A program left in a project folder, for example `git.exe`, could be run in place of the real one. An agent can write to that folder, so this ran it outside the gate. AgentOnTrack now stops Windows looking in the current folder first; your own check commands find programs as before.
- **Found and fixed before release:** on Windows, `agentontrack start` could run a `rundll32` program placed in the folder you started it from; on macOS and Linux, other users of the computer could see the pairing code in the list of running programs.
- **A drive or your home folder is no longer added as a project** when the dashboard starts there.
- **The website** shows one install command for your system with a Copy button, then four steps. An invitation is kept if you leave the page to confirm your email, in the same browser.
- Short answers on the phone and in the dashboard are no longer cut off.
- The dashboard shows task states in plain words: `VERIFIED` reads "Checked", and a finished task with no passing check reads "Done, not checked".
- **NOT TESTED: a physical phone, scanning the QR code, linking against the live account service, the Windows PATH change from a new installation, macOS and Linux, and 32-bit or Arm Windows.**

## 1.0.0-rc.11 (pre-release): voice, limits, folders from the phone

- **Folders from the phone.** Give a folder or a whole drive to your phones at the computer (`agentontrack access add`). A phone can then see folder names, and if allowed to control, create folders, open them as isolated projects and start several agents. `agentontrack remote setup` turns on phone starts, start-at-login and keep-awake in one step. Details: the maintainers' record "REMOTE_FOLDERS.md" (not published).
- **Isolation is not a sandbox.** It blocks the ordinary ways out of a folder; a determined agent or a script gets round it.
- **NOT TESTED: a physical phone, a real reboot or login start, macOS and Linux for start-at-login, keep-awake and real agents, and the Codex remote-control switch.** Real agents in an isolated folder were tried once each on one Windows computer (2026-12-25): Claude Code (Haiku) and Codex each read and wrote inside the folder, ran `git status` and were refused a read of a sibling folder.
- **Dictated prompts are tidied and shown before they are sent.** Claude Code or Codex does it for its own prompts, with no way to act, which uses your allowance; for other agents, or when the call fails, a simple tidy on your computer. Nothing reaches a coding agent until you press a second time.
- **A notification on a paired phone when a usage limit resets**, sent by your computer through the phone browser's push service. It names the agent, not the project or the prompt.
- **A queue and Auto-start.** After an agent hits its usage limit you can queue a task. Auto-start is off by default; when on, a queued task starts once at the reset, with nobody there, on a subscription login or a key. No provider has confirmed this is allowed, and you carry the risk.
- The computer must be on and awake with `agentontrack dashboard --allow-public-site` running. Details: the maintainers' record "VOICE_LIMITS_AUTOSTART.md" (not published).
- **NOT TESTED: a physical phone, a real microphone, a real usage limit, auto-start against a real provider, and delivery through Google's or Apple's push services.** Tried once each on one Windows computer: refine with real Claude Code and real Codex, reading Codex's real limit response, and one push delivered to Edge through Windows' push service. Phone screens were tested in a phone-sized browser against the Firebase emulators.
- **Fixed before publication, from a review by separate AI reviewers run by the project (not an independent audit).** Off Windows, PowerShell and cmd paths written with backslashes are now read as paths in isolated folders. A script of your own called `cli.mjs` or `cli/dist/index.js` is no longer taken for AgentOnTrack's. Queued tasks of archived or removed projects are held. `install`, `setup` and `project add` refuse an overlapping folder before writing anything. `self uninstall` refuses while a dashboard is running (a dashboard started by rc.10 is not detected, so close it first). `remote setup` and `remote status` say that start-at-login on Linux is NOT TESTED and may not start.
- **`agentontrack project remove <name|id>`** takes a project off the list after a typed code. Files stay; AgentOnTrack's hooks are removed.
- **Correction about phone control.** The rc.9 and rc.10 texts said phone control was switched off in those downloads. The downloads hold no account settings, but the live website does, and it hands them to a computer when a member links it. So pairing was not switched off. It has not been tested with a physical phone or end to end on the live project.

## 1.0.0-rc.10 (pre-release): many agents, one project

- **Fixed before publication, from a review of this code by separate AI reviewers, run by the project (not an independent audit).** Starting OpenCode or Copilot from the dashboard ran a hook command read from the project's own files, so a cloned repository could run code on Start; only the command AgentOnTrack recorded when it installed the hook is run now. A title alone could pass a call off as AgentOnTrack's own state tool. An action that failed, ran after being declined, or changed after being approved was not judged. A review run did not stop a hooked agent from writing. On Windows a program of the same name in the project folder could be run for a version check. Closing the dashboard could leave an agent's programs running. Settings files of the newer agents were not protected under a policy saved by an earlier version. None of the dashboard start path was in an earlier download.
- **If you installed hooks for Cursor, Copilot, Gemini, OpenCode, Devin, Kiro or Cline with an earlier version, install them once more** (`agentontrack install <agent>`, or Connect in the dashboard). AgentOnTrack can no longer tell that it wrote the old ones, so it does not run them.
- **Makers' terms were read** and are summarised in `docs/provider-terms.md`, with the conditions that decide whether you may use an agent this way shown when you connect it.
- **AgentOnTrack starts most agents people use, not only Claude Code and Codex.** One transport, the Agent Client Protocol, for Gemini CLI, Antigravity CLI, Copilot CLI, Cursor CLI, OpenCode, Cline CLI, Kiro CLI, Devin CLI, Qwen Code, Kimi Code CLI, Mistral Vibe, Goose, Hermes, Junie CLI and Auggie CLI. What was really run is in `benchmarks/results/acp-certification.json`; a listed agent is not a tested one.
- **Two kinds of gate, always named.** With a hook, the hook decides before each action, and the agent does not start unless that hook refuses a test request. Without one, only the agent's own request for permission comes first. A person connects such an agent after reading that, and an action it takes unasked that the policy would not allow ends the run. That is detection, not prevention, and the record says so.
- **One shared project.** Every started agent gets the goal, decisions, evidence and handoff tools over MCP, and any agent can hand its work to any other, to review it (read-only for agents started this way) or to go on with it. Approvals are never passed on. No agent starts another by itself.
- **Your own agent.** Add any program that speaks the protocol, with the same confirmation as an approval.
- **Hermes** can be started. AgentOnTrack checks that its hook is in the person's Hermes config, fails closed and was accepted by Hermes, and shows the missing step. It does not edit that file.
- AgentOnTrack never answers "always allow", never signs in to an agent, and removes provider key variables from the programs it starts unless paid API mode is on.
- OpenCode installed through npm on Windows can be started: its launcher points at a real program, which AgentOnTrack now reads.
- Found by running the real programs and fixed: Copilot CLI's summary of a command counted as a second command and asked twice; the names Copilot, Goose, Qwen Code and Hermes give AgentOnTrack's own tools were not recognised; OpenCode's first start in a project can take two minutes; an agent that switched to a mode that does not ask could still end as finished; Gemini CLI skips its hooks when another program starts it, so its hook is not counted as its gate there.

## Website redesign and invitation-only early access

Website and accounts only; the desktop program is unchanged from rc.7.

- **One design system for the site and the dashboard.** Shared tokens (byte-identical blocks, kept so by a unit test), bundled fonts under the SIL Open Font License (Inter for the interface and headlines, JetBrains Mono for code; served from the site's own files, so no third-party requests), a translucent header that marks the current page, refined buttons, cards, tables, forms, dialogs, toasts and skeletons, and motion that carries state: dialog and drawer entrances, a live-status pulse, counters that count up when they scroll into view, scroll-linked reveals in CSS alone. Every transition and animation sits under `prefers-reduced-motion: no-preference`; forced-colors mode keeps real borders. The phone layout now follows the light and dark themes like the rest. The final look (2026-11-11) is the owner's own, made in Claude Design from a staged copy of these sources and merged back: a steel-blue accent in place of the teal, square panels and hairlines instead of shadows, a rail with numbered stations down the landing page and in the dashboard's timeline and phase plan, registration marks on frames, 16:10 frames that show the 1440×900 captures whole, a header whose links drop to a second row before they fold into the menu, jump-key hints in the dashboard rail, and one-shot entrances for the headline, the terminal lines and chart bars; fades animate a mask rather than opacity so text keeps its contrast while it arrives, and everything still sits under the reduced-motion query.
- **Early access, invitation-only, enforced by the Firestore rules.** A three-step application form (popup about five seconds after arriving on the home page, once per session, never for someone signed in or who already applied; also behind the permanent Early access button and `/early-access/`). One application per address, keyed by the hash of the email; nobody but the administrator can read the pile. The administrator's review page (`/admin/`) shows tiles, a filterable table (status, operating system, agent tool, search), the full application, private notes, approve/reject, single-use expiring invitation links stored only as hashes, revoke and reinstate, tester feedback, insights, CSV/JSON export, and an audit log that no browser can edit. Using an invitation (`/join/`) creates the membership in one transaction with the redemption; expired, revoked, used or misaddressed links fail every rule. Every account feature (profile, preferences, summaries, the phone link, tester feedback) now requires an active member; revoking stops them on the next request. A new sign-in page with Google and email (GitHub behind `NEXT_PUBLIC_AUTH_PROVIDERS`), a password visibility toggle, plain error sentences and reset; no public sign-up anywhere.
- **Installs gated during early access.** With accounts on and `NEXT_PUBLIC_INSTALL_PUBLIC` unset, the install steps and the public-site dashboard's connection step are shown to active testers; visitors see how to apply and a plain note that the source and releases are public on GitHub regardless. The local dashboard address never depends on any of this.
- **Tester feedback.** Approved testers get a structured form: kind of report, rating, message, version, operating system, connector, and diagnostics only when pasted in and agreed to.
- **Dashboard:** the inert Diagnostics checkbox is gone (it recorded a preference nothing read); the Fork button is replaced by the sentence that explained why it was disabled; the Comparisons page no longer claims Codex and Hermes are not installed; the Settings intro says what the cloud features would send instead of "sends nothing anywhere"; the demo's Workspace no longer crashes on its Plan tab (the demo now answers `/api/plan` and `/api/discovery`).
- **Companion: no more stalls from agent probes.** `/api/agents` probed `claude`, `codex` and `hermes` (and Claude Code's login state) with synchronous processes on every request, and `/api/runtimes` did the same whenever its one-minute cache expired, blocking the companion for 4–9 seconds at a time on a loaded machine; the dashboard waited that long on a click. Both now share one cache; the first answer is still probed on the spot, and an expired answer is served as it is while an asynchronous process refreshes it. Found by the accessibility sweep, whose fifteen-screen walk also gets a timeout that matches it.
- **Measured, then made lighter.** The site declares Inter through Next's font loader (preloaded, with the fallback's metrics matched automatically), so the home page's headline no longer moves when the font arrives: its layout shift went from 0.101 to 0 at a 4x CPU slow-down. The application form is its own chunk, fetched when an Early access button is hovered or focused, a second and a half before the popup is due, or at the latest when the dialog is asked for; the dialog waits up to 400 ms for it so its entrance does not share frames with the chunk, and says so plainly if the chunk cannot be fetched. Home-page main-thread blocking roughly halved in the same measurement. `node scripts/measure-web.mjs --runs 3` now reports the median of three runs and keeps each run in the file; transfer sizes come from the browser's own request sizes.
- **The public-site dashboard gate loads without the application.** The welcome gate (sign in, connect, or the demo) is rendered from a small entry; the application is its own chunk, fetched when a session exists, after pairing, or for the demo. Before, the gate page evaluated the whole dashboard bundle (390 ms of script and 19 layouts at a 4x CPU slow-down). An entered demo now counts as a session, and the saved theme is applied before anything renders.
- **Dashboard charts enter cheaply.** The redesign grew every chart bar with a per-rect SVG transform animation, which Chromium runs on the main thread and repaints each frame; each plot now rises from its baseline once as a single composited clip-path reveal. (A trace later showed that the dashboard page the measurements load is the Welcome gate, which has no charts, so this change is a cheaper animation, not the cause of that page's blocking time; that is the gate loading the whole application bundle, noted as open.)
- **Two findings from an independent security review, fixed before publication.** A membership record can now be created only in the same transaction that redeems the invitation (the rules compare the redemption's time with the request's), so an invitation used long ago can no longer re-create a membership an administrator deleted. The administrator's CSV export neutralises cells that a spreadsheet would run as a formula. Also: the install page no longer shifts when it hydrates (the visitor's gate is what the server renders; a signed-in tester's check happens inside the same box).
- **Release tooling:** `scripts/release/live-check-early-access.mjs` applies on the live site from a real browser with a test address and expects the confirmation and then the duplicate refusal; `scripts/release/firestore-admin.mjs` reads, writes, lists and deletes documents with the project owner's CLI login (bootstrap and clean-up only: it bypasses the rules, and says so); `scripts/release/upgrade-rollback-check.mjs` installs an older release, upgrades, rolls back and uninstalls through the published installer in a throwaway home, against the real GitHub downloads; `scripts/measure-web.mjs --base <url>` measures a deployed site.
- **Privacy, terms, pricing and security pages** describe the applications, invitations, membership records, tester feedback and the audit log, what is kept and how to withdraw. The phone link remains tested against emulators only; the account features now run on a real Firebase project where the owner provisions one (`scripts/release/firebase-provision.mjs`; `docs/accounts-setup.md`).
- **Tests:** unit tests for the application model and the design-system contract; a browser spec for the popup, the form and its accessibility on Chromium, Firefox, WebKit and a phone profile; an emulator spec that walks the whole flow (apply, review, invite, join with email confirmation, gated pages, dashboard pairing and a saved summary, revoke, reinstate, export, withdraw) and makes the black-box requests an outsider, a holder of someone else's link, or an expired link would make, straight at the database. The existing emulator specs grant membership outright where the invitation is not the subject.

## Launch polish (2026-12-24, in the website and in 1.0.0-rc.9)

- **Shared links have a preview.** Every page now carries Open Graph and Twitter card data with a 1200 by 630 image made from the real dashboard in demo mode. Before, a link posted on LinkedIn showed no picture.
- **Home page:** while access is by invitation, the first buttons are Request early access and Try the live demo; Open workspace, which needs an account, follows as a link. The agents table said Gemini CLI, Copilot CLI, OpenCode and Cline had not run on the real programs; the project's records show they were, with a scripted model, so it now says that.
- **Dashboard:** Home uses the same corners and controls as every other screen; one arrow style for list boxes; the workspace's Handoffs tab is no longer cut off; a long title in Recent sessions no longer pushes its status past the edge; a run with no recorded ending reads "interrupted", not "orphaned".
- **Dependencies:** `websocket-driver` (one critical and seven high advisories) and `semver` (one moderate) moved to fixed versions. Both arrive through other packages; the website never loads the first.
- **No more wait on "Connecting…" after pairing.** The first check for installed agents ran one program after another in the companion's only thread, so every other request waited for it. The checks now run side by side in the background, and Home says "Checking agents…" until they answer.
- **Unnamed sessions can be told apart** in Recent sessions: "Claude Code · 9:19 PM" instead of the same title on every row. A search with no match no longer lists three empty sections under the message.
- **A designed invitation email.** The admin page now makes a finished email with a preview, copies it with one press, and opens a message with the address and subject filled in. Before, it gave a bare link.
- **A page of our own for account links** (confirm an address, choose a new password), used only after a press. The emails still open Firebase's stock page until the owner sets the link address in the Firebase console. The invitation tab now continues by itself once the address is confirmed.
- **Full terms**, accepted when applying or creating an account: what the user is responsible for, provider terms, no warranty, limit of liability.
- **`agentontrack self uninstall --purge` deletes everything again.** It left `hook-trust.json`, `remote.json` (the phone link's keys, if one was ever set up) and `remote-idem.json` behind. Found by the clean-install test of the first rc.9 build, which was not published. A test now compares the list with what the code writes.
- Screenshots and the tour were recorded again from the current build.

## 1.0.0-rc.9 (candidate; security fixes from the 2026-11-19 audit; desktop only)

The version is rc.9, not rc.8: the `v1.0.0-rc.8` tag points at public source `8a0c8bb` (core `9507010`), which predates every Codex fix below, so binaries carrying them must not appear under that tag. rc.8 was never built or published.

**Codex runs are now held to a stricter rule than the standard profile (2026-11-21).** For Codex only (Claude Code and other agents on `standard` are unchanged, with control tests): a shell command AgentOnTrack cannot read is held for a human approval bound to that exact command (before, one approval for the label `codex` covered any opaque command); a tool that is not a plain shell command or a file patch (an MCP call, a REPL, an unknown tool, an unparseable patch) has nothing an approval could be scoped to and is denied. A command proved to be a plain read still runs. Also: `Remove-Item` / `rm` / `Move-Item` with no path the classifier can read (the target comes from a pipeline) was classified as a harmless read; it is now an unknown target and opaque. Per run, Codex is started with `--disable plugins --disable multi_agent` and `-c mcp_servers.node_repl.enabled=false` (verified against codex-cli 0.171.0 on 2026-11-21; nothing in the person's configuration is edited), and is not started if its tool list cannot be read or any enabled tool cannot be switched off.

**Easier to use (2026-11-21).**
- **Phone button, top right.** Opens a panel with the short address `pandeysatyam.com/agentontrack/m` (shown whole, with a Copy button), whether this computer is linked and online, and three plain steps. The site gains the `/m` page that forwards to the phone controller (and offers the link if scripts are blocked). On the local `127.0.0.1` dashboard, which has no account features, the panel points at the site dashboard for the one-time linking. Phone control is still experimental and says so; the short address works once the site is deployed.
- **A personal phone link for every member, shown right after sign-up** (the invitation's "You are in" screen and the account page): `…/agentontrack/m/#for/<tag>`. The tag is the first 60 bits of SHA-256 of the account id, computed in the browser and stored nowhere. **It is not a credential**: nothing is looked up by it, every phone data path is still built from the signed-in account, and access still needs the account, a linked computer and the phone approved on that computer. What it does: it opens the phone controller, tells the owner "opened with your personal link", and warns anyone signed in to a different account ("this link is for a different account", sign out or continue as yourself). The tag sits in the address fragment (never sent to a server) and is removed from the address bar; a malformed fragment is ignored. The desktop Phone button shows the signed-in person's link. Also fixed: after signing in from the phone, `?next=mobile` was ignored and the person was left on the account page. **Experimental: tested with local emulators only (spec written for CI; see PRODUCT_READINESS), not on a physical phone, in in-app browsers (Gmail, WhatsApp) or on a real Firebase project.** An installed home-screen app starts without the tag and falls back to the ordinary sign-in.
- **Agent dropdown on Home** lists every installed agent: runnable ones can be chosen, the others show "cannot run yet", disabled, with the reason and their own **Connect** button underneath. The placeholder reads "No agent ready".
- **Verification email** redesigned: clearer wording, "what happens next", a "we never ask for your password or keys" notice, a one-time-link note, dark-mode and phone layouts, an Outlook-safe button, and no images or tracking. Firebase's own default email is edited only in the Firebase console (the project's plan refuses template writes), so the redesigned message is sent only through `scripts/release/send-branded-email.mjs`.

**Known Codex limit (release blocker for Codex).** On the test computer Codex's own Windows sandbox cannot start: its helper sits at a 272-character path and Windows long paths are off, so Codex reports "path not found". Codex's commands there are therefore contained only by AgentOnTrack's approval gate, not by an operating-system sandbox, and network restriction was not tested. AgentOnTrack does not claim OS-level containment for Codex.

**Found on 2026-11-20 by running the real Codex CLI (0.171.0) through the companion, fixed with tests that fail without the fix:**

- **Codex could edit any file without a decision on which file (P0, SEC-39).** Codex asks for approval before a file edit but does not list the files in the request. The gate treated the unknown target as opaque execution, which the standard profile allows, so an edit of `.codex/hooks.json` (the hook file itself) was accepted. The files are now taken from the item Codex started; if they cannot be known the change is declined.
- **A quoted Windows program path hid the real command (P1, SEC-40).** `"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe" -Command 'git push origin main'` lost its backslashes when read, so the program was unknown and the command passed as opaque execution: a push, write or delete would not have been held. Windows drive paths are now read as paths.
- **Codex tools that run outside the gate (P1, SEC-41).** An MCP server loaded by Codex (a JavaScript runner added by a desktop app's plugin was observed editing a file) runs in its own process, with no approval request. AgentOnTrack now asks Codex which servers are enabled, switches each off for the run with `-c mcp_servers.NAME.enabled=false`, and **refuses to start Codex** if any cannot be switched off, naming the tool. On a computer where such a tool cannot be switched off, Codex shows "Cannot run yet" and does not start. Nothing in the person's Codex configuration is edited.
- **Codex could not start from AgentOnTrack on Windows when installed with npm (P1).** The npm launcher is a `.cmd` file that was started without a shell ("spawn codex ENOENT"). The launcher's script is now started with Node directly; an unreadable launcher is refused rather than handed to a shell.
- Every run defaulted its model to Claude's `haiku`, which a ChatGPT sign-in rejects for Codex: a Codex run with no chosen model now uses Codex's own default (P2).
- Listing Codex models started Codex in the person's project folder and could leave it locked; it now runs in the temporary folder (P2).
- A read-only Codex run could not read a file (reading needs an approval and all were declined). Only a command proved to be a plain read is accepted; writes, pushes, deletes, opaque programs and every file change are still declined (P2).
- A request still being served while the companion shut down could reopen a project afterwards (P3).

A security release. Every item is from a self-run audit (`docs/security/AUDIT-2026-11-19.md`), fixed with a test that fails without the fix. No independent party has reviewed it. Upgrade from rc.7: the same install command with `--version 1.0.0-rc.9`. **After upgrading, each browser pairs with the dashboard once more.** Projects stay connected: hooks that are exactly this installation's own command are recognised automatically (see "Hooks" below).

**What the agent can no longer slip past the gate**

- A program name with a Windows suffix or a folder is the same program: `git.exe push`, `npm.cmd publish`, `curl.exe -T`, `docker.exe push` are a push, a publish and an upload. Before, they were "an unknown program", which the standard profile allows.
- Every way git sends commits is a push: `git send-pack`, `git subtree push`, `git lfs push`, `git svn dcommit`, `hub push`, `gh repo sync`.
- Indirection is held for approval: defining a git alias, rewriting a remote (`git remote set-url`, `git config remote.*`, `url.*.insteadOf`), a git verb that is not one of git's own commands, `gh alias`, `gh extension`, `--upload-pack`.
- A wrapper no longer hides the command inside it: `cmd /c`, `Start-Process`, PowerShell `-EncodedCommand` (decoded and read; unreadable text is held), `timeout 5 ...`, `sudo -u x ...`, `xargs` feeding a known program, `git rebase -x`, `git submodule foreach`.
- More tools are recognised: `gh gist create`, `gh repo edit|delete|fork`, `gh workflow run`, `yarn npm publish`, `rsync` to another host, `rclone`, `gsutil`, `azcopy`, `ftp`, `tftp`, `bitsadmin /upload`, `git send-email`.
- This makes the gate ask more often than before for git commands that use a personal alias (`git co`) or change a remote. That is the cost of not guessing.
- The gate cannot be made slow. A command built to take a long time to read (a very long run of digits, thousands of parts) is decided in milliseconds or held without being parsed: a command of more than 50,000 characters outside here-document bodies, or with more than 200 separate effects, is held for approval. Some agents run the action when the gate does not answer in time, so this closes a way round it.

**The local dashboard**

- The session cookie alone no longer does anything. A browser sends it to every port on 127.0.0.1, so a page served by another local program could receive it. The dashboard now also sends a second value, kept in storage that browsers isolate by port, on every request including reads, and the companion never hands that value to a caller that does not already hold it. Each browser pairs once more after upgrading.
- A protected file cannot be saved through another spelling of its name (`./GOAL.md`, `GOAL.md.`, `GOAL.md::$DATA`, a link, a different case on Windows and macOS).
- Disconnecting an agent removes the gate, so it now needs the same confirmation code as an approval.
- **Hooks.** AgentOnTrack records the exact hook command it writes for each project. A hook file that came with a cloned repository, or that was changed afterwards, is never run by AgentOnTrack and no longer shows as "connected": press Connect to replace it. A project connected by an earlier version is recognised without that step when its hooks are exactly the command this installation writes.
- A project folder is judged on its real location: the home folder, a folder that contains it, AgentOnTrack's own data folder and folders of keys and sign-ins are refused under any spelling.
- With a valid code, acknowledging a mismatch or accepting test changes for something that does not exist is refused instead of being written to the record.
- `agentontrack run` on Windows no longer passes arguments through a shell where it can avoid one, and escapes fully where it cannot: a prompt containing `" & command & "` is passed as text, not run. The pairing code draws each symbol uniformly.
- The public-site dashboard refuses to run inside another site's frame.

**The phone link (still switched off in this release)**

- "Unlink and revoke every phone" really revokes them. Before, an older copy of the state was written back and every phone stayed trusted.
- A phone can be revoked, and is listed, while the link service is not running.
- The phone works out the computer's fingerprint from its key instead of showing stored text; it accepts only the answer to its own request and only the snapshot it asked for; a request expires about half a minute after the phone stops waiting, so "the computer did not answer" cannot become a run that starts minutes later.
- Running a plan's check commands from a phone needs the same setting as starting an agent from a phone. A diff of a protected file is not shown on a phone.

**Accounts (Firestore rules; deployed separately from the program)**

- When a member is revoked, the limited account of their computer stops with them. A member cannot name their own account as the computer's.
- Usage counts accept short agent ids only; every phone-link field has a type and a size.
- The administrator's private notes about an application are kept where the applicant cannot read them.

**Website**

- No dialog opens by itself. The early-access form opens from its button.
- The copy buttons say so when the clipboard is blocked. The mobile menu closes on Escape and after a link is followed.
- The dashboard's Evaluations screen no longer scrolls sideways on a phone.
- Next.js 16.4.3 to 16.4.6 (two moderate advisories about `use cache`, which the site does not use; the build refuses a vulnerable version).

**Model roles**

- Plan, Build, Review and Verify as four stages, each authorized by you with the agent and model you choose; the model the agent reported using is recorded next to your choice. Nothing starts the next stage by itself.
- A model of the Fable family may charge usage credits on top of a subscription: it is refused unless you accept that for the run. No other model name is treated as "included"; that depends on your account.
- Codex's own model list is read (read-only, no run is started) where Codex is installed and signed in. **Not tested against a real Codex.**

**Tests and tools**

- A sweep of every page and dashboard screen at six widths from 320 to 1920 in both themes; every enabled button clicked; every internal link resolved (`e2e/uat-sweep.spec.ts`).
- One table of every human-only operation, each refused without a fresh code from the same session (`packages/companion/test/human-ops-table.test.ts`).
- `scripts/uat/build-inventory.mjs` reads every route, command, tool, page and rule from the code and lists the tests that name each (the maintainers' record "INVENTORY.md" (not published)).
- CodeQL analysis on the public repository.

## 1.0.0-rc.7 (pre-release candidate; desktop only)

- **Cross-review is gated.** `POST /api/workflows/cross-review` runs a builder and then a reviewer with nobody acting in between, so it now follows the same server-side policy as the other chained paths: it needs an unattended-runs grant for the project (it spends one grant run for each of its two runs) and an agent signed in with your own API key while paid API mode is on. Otherwise it is refused with 409 and a message naming the compliant paths. New `POST /api/workflows/review {runId, reviewer, model}` is the manual two-step path: you start the build, then start one reviewer run from a validated handoff of that finished run. It starts exactly one run, supports Idempotency-Key, needs no grant and works with a subscription sign-in. The dashboard session view has a Review this run button. There is no cross-review control in the dashboard or on the phone, so nothing there changed.
- **Per-run limits without invented dollar figures.** Every start route takes `maxMinutes` (1 to 240, default 30); the companion ends the run's process tree when it is reached and records `Stopped: the time limit of N minutes was reached`. The dollar cap (`--max-budget-usd`) is passed and recorded only for an agent signed in with an API key while paid API mode is on; for a subscription or unidentified sign-in no dollar cap is passed, no dollar cost is recorded, and the dashboard shows Time limit (minutes) instead of a dollar field. Clients that still send `maxBudgetUsd` are not broken. Claude Code 2.1.318 has no `--max-turns` option, so there is no turn limit.
- **Usage limits are reported plainly.** When a provider run ends with a usage, rate or quota limit message, the run shows `<Agent> says its usage limit was reached. Your session and context are kept: resume it later, or start the same task with another connected agent.`, is recorded as stopped (not failed) with `limitReached`, and its session stays resumable. The dashboard session view shows the message. NOT TESTED against a real provider limit; tested with scripted agents.

## 1.0.0-rc.6 (pre-release candidate; desktop only)

- **Scope:** desktop companion and dashboard. Cloud-backed phone control is **off** in this build (no Firebase configuration; the phone address says so). It stays in the source for later certification. Provider-terms questions are open (docs/provider-terms.md); nothing here claims compliance.
- **Security triage fixes:** Stop ends the agent's whole process tree on Windows (POSIX descendants get SIGTERM then SIGKILL after 2 s; POSIX is untested locally and runs only in the Linux and macOS CI jobs); a phone can no longer approve a write to a protected file or outside the project; error text sent to a phone has file paths removed (a path is removed to the end of its line, so text after it goes too) and is cut to 300 characters; the phone is off in this build; `/api/feedback` refuses above 1 MiB; a regression test for the Codex read-only sandbox wiring. Open Lows are listed in docs/security/PREVIEW_TRIAGE.md (no aggregate spend or run cap, no signal handler to stop agents on exit, `remote.json` keys unencrypted, transcript settings).
- **Server-enforced autonomy policy:** multi-phase continue, retry loops and the dashboard's run-the-plan (now a server route, `POST /api/plan/continue`) need an autonomy grant (project, run budget, expiry, cancel; terminal-code proof) and are refused for subscription sign-ins even with a grant; phone-started runs need `allowMobileExecution`. Retries of a start use an `Idempotency-Key` (the earlier 5-second duplicate guard is gone). Also: transcript retention governs agent answer text; 4-agent cap; 2000-line output cap with a marker; agents stopped on dashboard exit; plain errors for a missing or signed-out agent (Claude and Codex); Claude read-only adds `--strict-mcp-config`.
- **Attachments:** Claude Code read an image and a PDF given by path in one live trial each. The Codex attach hint says Codex has no PDF input. Voice dictation is not verified with a real microphone.
- **Phone New session and sessions pane:** claude/Codex feature parity is not complete (fork, effort, steering, queueing, native audio, subagents are missing).
- Earlier unreleased items:


- **Fix:** stopping a run that is not running (finished, or already stopped) from the dashboard is now refused with "That run is not running.", as the phone already did, instead of marking it stopped again and answering 200.
- **Stop tells the truth:** a stop answers "stopped" only once the agent process has exited, hard-kills one that ignores the first signal, and reports a signal that cannot be delivered or a process that will not go as a failure instead of as stopped (HTTP 500; the phone gets a `stop-failed` refusal with the reason).
- **Dashboard:** a stale Stop click, or a run that ends while the plan's cancel loop is stopping runs, no longer fails silently or aborts the loop; a failed stop is shown.
- **Tests:** deterministic cancellation tests with a real process and a gate file (no timers); the phone-cancel end-to-end test no longer acts on a stale row from the test before it. See docs/release/FLAKE-phone-cancel.md.

## 1.0.0-rc.5 (candidate, built and certified on the private branch, not published)

- **Fix, Codex:** the model name `default` is now sent as no model. A ChatGPT sign-in rejects the literal name, so every such run failed within seconds; found by the first real Codex run.
- **Codex sign-in detection:** the run list asks `codex login status` and shows subscription or API-key; a metered Codex sign-in is refused unless paid API mode is on.
- **Plan editor:** a refresh from the server no longer overwrites unsaved edits (fixed a Windows CI timeout).
- Real-agent evidence: `live-codex-appserver.json`, `live-codex-resume.json`, `live-handoff.json` (one trial each).
- **Codex through its app-server** (default transport). Each action Codex asks to take waits for AgentOnTrack's answer, from the same decision engine and approval records the hooks use. Accepts are one-time only; anything unclear, forgotten or timed out is declined. **NOT TESTED against a real Codex** (none installed on the build machine): fixture-tested only. `docs/codex-setup.md` has the steps, and `node scripts/live-codex.mjs` is the check that will settle it.
- **Runs inside isolated worktrees** (`worktreeId` on a run). The project's hooks are copied into the worktree and must refuse a test request from there before the agent starts. The hook command names the main project, so the worktree's actions are judged and recorded there. The copied hook file is left out of diffs and commits. One real Claude run was checked end to end (`benchmarks/results/live-worktree.json`, 1 trial).
- **Fix, Windows:** Claude Code's Bash tool uses Git Bash, where `/tmp/x` and `/d/x` are the Windows temp folder and drive D. They were read as `C:/tmp/x`, so a write inside the project was held for approval. Found with a real agent (a managed-loop run was blocked). Fixed for the Bash tool only.
- A real managed goal, plan and phase run with Claude Code verified a phase by running its check itself (the maintainers' record "live-loop.json" (not published), 1 trial).
- A test that lists every skipped test with its reason, so a new skip is a reviewed decision. Adversarial tests for the Codex approval boundary.
- Not claimed: any token or time saving; anything about platforms other than the one Windows machine used for real-agent runs.
- **Codex through `codex exec`, with attachments (text and PNG), resume and a write, ran against a real Codex** (the maintainers' record "live-codex-exec.json" (not published)). The first attempt failed for a reason the product did not explain: Codex refuses a folder that is not a git repository. A failed Codex run now shows what Codex printed.
- **Fix, release:** the VS Code extension manifest still said rc.3. It follows the program version now, and a test enforces it.
- **Codex commands that fail are visible:** a failed or declined Codex command is shown in the run with its exit code and output tail, and the cross-review workflow warns when the builder changed nothing. Found by 3 failed real handoffs in 18, where Codex gave up after one failed command and the run still said finished.
- **Command-failure recovery (Codex):** if a Codex turn ends right after a failed command with nothing succeeding after it, AgentOnTrack sends one fixed follow-up (no command output in it) in the same thread asking Codex to try another way, and shows `[recovery]` or `[unresolved]` in the run. Off with `codexRecoveryTurns: 0`.
- **An unchanged project is not a success:** a cross-review whose builder finished but changed nothing now ends as `builder-changed-nothing`; no handoff, review or checks run.
- **Experimental labels:** phone access and sign-in carry an "experimental" label and a plain note (emulator-tested only). The Codex catalog text and the website no longer say Codex starts only in its own terminal or was never run.
- **Binary-only distribution:** `scripts/release/binary-distribution.mjs` checks a release folder (checksums, five platforms, licences, no source, no credentials, no personal paths) and assembles a binary-only folder; the maintainers' record "DISTRIBUTION.md" (not published) is the proposal. Nothing is published.
- **Docs:** the compatibility table and the agent catalog no longer say Codex was never run with a real sign-in.
- Repeated real-agent runs (3 trials each, one Windows machine) and what they showed: the maintainers' record "CERTIFICATION.md" (not published). A build-repeatability check (`scripts/release/compare-builds.mjs`).

## 1.0.0-rc.4

- A new first screen: choose to continue on this computer, sign in (Google, GitHub or email, once the site's owner switches accounts on), or look at a labelled demo. Signing in never gives the website access to your computer.
- Connecting a computer is a guided step. The page looks for AgentOnTrack on your computer by itself, shows how to get and start it if it is not there, and asks for the one-time code from your terminal. If the computer stops answering, a clear screen offers Retry, Connect again, Download and the local dashboard.
- Projects registered on your computer appear as soon as it is connected, with search, sort, archive, and a way to find Git repositories inside one folder you name, import a folder, or copy a GitHub repository.
- A searchable catalog of 18 agents, editors, model servers and research tools, each with its maker's install page, how it connects, what has really been tested, and what it can and cannot do. Only agents that can really be started from AgentOnTrack show a Run control, decided by the helper.
- Six places to go: Projects, Workspace, Agents, Activity, Analytics, Settings. A Results and evidence center, with an exportable receipts file.
- Reading source files from the public site now needs a short permission you give in your terminal. The dashboard page has a Content-Security-Policy. `agentontrack dashboard --allow-origin` takes a dedicated hostname.
- Optional anonymous usage counts, off by default, with a preview of exactly what would be sent.
- Not changed or not claimed: sign-in is written and tested against emulators only, and is off until the owner creates a Firebase project. Only Claude Code starts from the product. AgentOnTrack still used more tokens and time than the agent alone in its own benchmarks.

- **Phone remote control** for projects that already exist on a computer you have linked: sign in with the same account, compare fingerprints, approve the phone at the computer, then see progress, phases, activity, evidence and suggestions, send a prompt, stop, pause, continue or loop a phase, handle handoffs, and decline or (for small file writes only) approve. Everything is signed and encrypted end to end, rate-limited, and the computer checks every request against the current goal, plan and approvals. It has no terminal, no code editing and no project creation. Installable as a PWA. Details and limits: docs/workspace/PHONE.md.
- **Plans**: a goal becomes editable phases with dependencies and acceptance checks; limits are enforced by the computer; a managed loop repeats a phase until its checks pass (at most five rounds) and can be cancelled.
- **Agent and model discovery** from what the computer really reports (a runtime's own session init, its config, models used in recorded runs, local model servers). A listed model is never called available to you; only a run that used it says "worked here".
- **Commands**: a prompt starting with a slash is sent only if that agent reported the command. Otherwise it is refused with the reason.
- **Next-prompt suggestions** (at most three, from the record, each with the fact it came from, an editable prompt and a recommended agent), in the website, on the phone and with `agentontrack next`. `agentontrack models` lists models.
- Fixes: a configured agent command counts as installed; password reset says the same thing whether or not an account exists.
- Not claimed: sign-in and the phone link are verified only against the Firebase emulators until the owner creates a project; Android and iPhone results are device profiles, not physical phones.

## 1.0.0-rc.3

- A redesigned dashboard and site: one set of design tokens, a command palette, grouped navigation, light and dark themes, and an accessible dialog that traps focus.
- A **Workspace** screen: project files with a hash-checked editor that refuses to overwrite a changed file, Markdown preview, a prompt composer with live output (Claude Code), team roles, approvals, handoffs, isolated git worktrees with diffs and merge, verification and receipts. Resizable panels, saved layout, focused mobile views.
- VS Code extension (`agentontrack-vscode.vsix`): a sidebar over the same companion. It confirms nothing by itself, and only reads in an untrusted workspace.
- CLI commands for projects, agents, team, handoff and usage, with JSON output.
- Team roles and workflows, including `spec-review` (draft, structure check, fresh-session reviewers, go or no-go, a person approves) and a deterministic spec structure check.
- Handoff v2 with revalidation: approvals are never carried over, and a stale handoff needs a person's acknowledgement.
- Not changed, and not claimed: AgentOnTrack still used more tokens and time than the agent alone in its own benchmarks. Only Claude Code starts from the product. Cursor, Antigravity, Devin and Kiro are not tested on the real programs.

- The dashboard opens on a grid of projects. A project page shows its overview, workflow timeline, usage, verification and environment, using only companion endpoints from 1.0.0-rc.2.
- A saving appears only against a baseline the user enters, kept in the browser. A negative one is shown as a cost. Without a baseline, it says Unavailable.
- The website has a new layout, and optional accounts, off unless a Firebase config is set at build time.

## 1.0.0-rc.2

- One provider layer over the same engine: Copilot CLI, Gemini CLI, OpenCode and Cline verified on the real programs with a scripted model; Cursor, Devin and Kiro written from docs and never run on the real programs.
- `agentontrack providers`, `mcp-config`, `research`, and `run` and `install` for each platform.
- A pre-action hook that cannot read a request now refuses it.
- Host config folders are protected paths, so an agent cannot edit its own hooks.

## 1.0.0-rc.1, not yet published

First installable version.

### Added

- Installers for Linux, macOS and Windows, with a bundled Node runtime and checksum checks. No administrator rights needed.
- `agentontrack setup`, `self upgrade`, `self rollback`, `self uninstall [--purge]`.
- `agentontrack run codex`: refuses to start unless the hook answers, and uses the Codex OS sandbox with the network off and `/tmp` closed.
- `agentontrack anchor config|push|verify`: appends the log head to a git remote, which catches a same-user rewrite of log and witness if that remote refuses force-pushes.
- `agentontrack task accept-weak`.
- Agents and hook failure behaviour on the dashboard.

### Changed

- **A weak check now withholds VERIFIED** until a person accepts it. Before, it only warned.
- `agentontrack verify` finds files changed while no hook fired.
- The public site can change nothing without a code shown in your terminal for that exact request. Its sessions are tied to its origin and last two hours.
- Read tools no longer start a hook process. A premature completion claim now reports to you instead of costing a model turn (`stopCheck: block` restores the old way).
- Strict mode recognises more read-only commands and harmless variables on allow-listed commands.

### Removed

- Hosted accounts and cloud sync. They were never deployed. The website is static.

### Measured

Benchmark v4, 162 runs. It shows no token savings, more time than the bare agent, and that goal text alone matches task success. See `benchmarks/README.md`.

### Known limits

See `SECURITY.md` and `docs/compatibility.md`.
