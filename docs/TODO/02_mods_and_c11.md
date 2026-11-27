# Phase B · Beside c11: jump to the terminal, reply from Foreman, know who needs you

**Second phase of [00_roadmap.md](00_roadmap.md); needs phase A ([03_feed.md](03_feed.md)).** Read
first: [../reference/protocol.md](../reference/protocol.md) (batch queue, claims, the contract),
[../reference/plugin-hooks.md](../reference/plugin-hooks.md) and
[../reference/terminal-host.md](../reference/terminal-host.md) (how idle delivery works today through
ptyd). A guideline, not a spec: reach each step's goal the simplest way the evidence allows.

**Gates:** roadmap decisions 1–4 are approved. B2's user-wide install still writes `~/.claude/`, so
confirm with Xander at the moment of installing, and only after B1 has shipped. B3–B5 can be built and tested against sessions started
with `claude --plugin-dir <repo>/plugin` before the install happens.

## Goal

Xander's sessions run in c11. From Foreman he (a) clicks a session and lands in its c11 panel,
(b) types a reply that reaches the session whether it is mid-turn or idle, (c) sees which sessions
wait on a permission prompt or a question, and (d) gets a desktop notification for those and for
finished turns. Foreman hosts no terminal for any of this.

## Steps

| Step | Work | Exit evidence |
|---|---|---|
| **B1 · Light contract** — **done (contract + skill)** | The default SessionStart contract is now a few optional lines; the old text is the full contract, chosen per project via `full_contract_projects` in `~/.foreman/config.json` (see [protocol.md](../reference/protocol.md)). **Left:** the UI counting a batch as delivered at `transport_sent` or a corroborating prompt marker (`seen`/`acted` only when sent); the batch delivery text in `delivery.ts` still asks for a `foreman_inbox` ack; the live light-contract haiku check (needs Xander's go-ahead); add the CRM folder to `full_contract_projects` in the real config. | Contract tests updated (done); live haiku check pending. |
| **B2 · User-wide install** | With Xander's go-ahead: install the plugin for the user so every `claude` he starts registers as observed. Check `managedClaudeArgv` still skips `--plugin-dir` then. Hooks already map `Notification` types to states (`waiting_permission`, `waiting_input`, `idle`); confirm the current type names (`permission_prompt`, `idle_prompt`, `elicitation_dialog`, `agent_needs_input`) against a debug run (`FOREMAN_HOOK_DEBUG=1` logs field names only). | A session started plainly in c11 appears as observed, with needs-you flipping on a real permission prompt. |
| **B3 · Jump** | A focus route: the daemon runs c11's CLI (`/Applications/c11.app/Contents/Resources/bin/c11 focus-panel --panel <id>`, fixed argv, id validated) and brings c11 forward. Session → panel mapping: find out which is reliable, in this order: an identifier c11's `claude` wrapper puts in the session's environment (record its **name/id only** at SessionStart; note ptyd scrubs `C11_*`, plain c11 sessions keep them), else `c11 tree --all` / `c11 agents --json` matched by pid. No mapping → the button copies `claude --resume <id>` instead. `o` and a click on the row's terminal icon trigger it. | From Foreman, one keypress focuses the right c11 panel for three sessions in two workspaces. |
| **B4 · Reply** | The thread's reply box creates a one-note batch (the queue, claims and hook routes exist and already serve observed sessions mid-turn). New: **idle delivery without ptyd**. Spike both candidates on a haiku session (ask first), pick one by evidence, record the verdict in `reference/terminal-host.md`: (1) `c11 send-panel --panel <id> <text>`: read `c11 guide` for what its default guard checks and what `--allow-unguarded` skips; (2) a Claude Code **mod** calling `$.prompt.submit` (notes below). Whichever wins keeps today's rules: claim in the journal before sending, a send that can't be confirmed is `uncertain` and holds the queue, nothing is typed on a guess, the `UserPromptSubmit` marker corroborates. `⌘↵` sends at once (roadmap decision 4); a clicked answer to a single question sends at once with a few seconds of undo. | Reply reaches a c11 session while busy, while idle, and after an Esc; exactly one turn per reply; no duplicate claims. |
| **B5 · Notifications** | A desktop notification when a session enters `needs_you`, and when a turn finishes into `unread` while Foreman is not the focused window. Once per state change, never for `working`. It must fire with the browser tab in the background; clicking it opens Foreman on that session. Daemon-side (`c11 notify`, or `osascript`) is likelier to meet that than the browser Notification API; choose by test. A mute switch per project. | Two real sessions: one permission prompt and one finished turn each notify once. |

Later, only if wanted: approve a permission prompt from Foreman. The `PermissionRequest` hook can
return allow/deny, so a hook that waits on a click is possible, but it holds a hook open (rule 2:
hooks never block Claude) and Xander mostly runs auto mode. Needs its own decision.

## What is known about the two idle-delivery candidates

**c11** (CLI checked 2026-11-26): `focus-panel`, `send-panel` (guarded by default), `send-key-panel`,
`notify`, `agents --json`, `tree`, `identify`, `claude-hook`. c11's `claude` wrapper injects
`--session-id` and a temporary `--settings` hooks file, so a c11 session runs c11's hooks and
Foreman's side by side; that coexistence is untested. Works only for sessions inside c11.

**Mods** (docs read 2026-10-23 and 2026-11-26; local Claude Code 2.1.332). A mod is a plugin whose
`hooks/hooks.json` names a JS module (`modules: ["./register.js"]`) that runs inside the Claude Code
process, unsandboxed. Docs: `code.claude.com/docs/en/plugins/mods/` (`overview`, `api`, `events`,
`interface`, `reference`); local skill `plugin-authoring`. Relevant parts:

- `$.prompt.submit({ text, asUser? })` waits for idle, then starts a turn. Without `asUser` Claude
  reads the text after a sentence naming the mod. **After the user presses Esc, queued submits are
  dropped and new ones refused until the user types again**; that must become an explicit
  `uncertain` / returned-to-queue receipt, never a silent resend.
- No socket listener: a mod **pulls** (timers via `$.clock`, `$.http.fetch`, `$.fs`, `$.process.spawn`).
  It can read the batch queue from the journal files directly, as the hook does; that also answers
  how it authenticates (it doesn't need the daemon).
- It knows its session (`$.session.id()`); map to the Foreman target the way `src/hooks/stamp.ts` does.
- Also available: `turn.complete` (final text in `e.answer`), `$.session.usage()` (context %, cost),
  `$.agent.list()`, a band above the prompt with `Button`s, a redraw of the `AskUserQuestion` picker.
  A mod cannot touch the permission dialog and gets no "dialog is open" event.
- Works in any terminal, not only c11. Mods are a research preview and skipped under
  `disableAllHooks` / `allowManagedHooksOnly`. Check it loads through `--plugin-dir` too.

If the mod path holds, `src/ptyd/readiness.ts` (version-coupled to the TUI layout) leaves the
delivery path entirely.

## Not here

Hosting terminals (ptyd is frozen, see the roadmap), Foreman agent-to-agent messaging (Claude's
`SendMessage` covers it), answering native permission prompts by typing into a panel.
