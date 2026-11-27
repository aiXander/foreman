# Foreman

## Mission

**End goal: HTML replaces terminal text as the interface between the human and their agents.** In a
terminal the human reads walls of text and the agent can never use images, colour, layout or a Yes/No
button. In Foreman each session gets one HTML surface in two layers: the **card**, the common layer
every session has (goal, progress, click-to-answer questions, decisions, handover, Send), and an optional
**page**, a custom layer the agent builds per project (the CRM dashboard is the first) and can add
mid-session when that helps. The human clicks, edits and types there; the agent sees what changed and
responds, and may reshape the page. Every agent stays a real, unmodified Claude Code session (TUI, slash
commands, permission prompts, its own tools); Foreman adds the surface and the channel back, never a
replacement agent runtime. It is Xander's tool first (public maybe later), and it earns replacing his
terminal multiplexer (c11) only if the visual surface clearly lets him take in more from agents than
reading terminal text. Every design call follows from this:

- **Thin over structured.** Agents are good at writing HTML and humans at reading it, so rich UI is a
  plain HTML page the agent edits with its own tools (D20). Foreman adds only what an agent can't do
  itself: hosting, showing, reloading, saving the human's direct edits to data files the agent declared
  writable, and carrying what the human says back as messages. No component
  catalogs, schemas or per-domain APIs.
- **Native over bespoke.** Agents use what Claude Code already has (Read/Edit/Grep, Bash with `jq`, git,
  its permission and checkpoint machinery). Foreman adds no helper scripts, write formats or write
  rituals; agent instructions (a project's `CLAUDE.md`, the skill) say *what* to change in plain words.
- **Attention is the product.** The measure is the human's effort to supervise and steer: cards with
  goal/progress/needs-you, answers by clicking, one Send per batch, one click to the live terminal.

How: a Bun terminal host (`ptyd`) runs the real Claude TUIs; a Claude plugin (hooks + MCP tools + skill)
records what each session does and lets it report; a local daemon (`foremand`) + React UI show it all.
Single user, local only, macOS first, MIT. Nothing is deployed.

**Built:** phases 1–2 (terminal host, journals, hooks, daemon + UI, the `foreman_*` protocol, batch
delivery, Send/Pause/Stop, peers via Claude's native `SendMessage`) and phase 3's pages, including the CRM
trial (the page in `~/Documents/me/CRM`, saving through Foreman).

**Heading (re-planned 2026-11-26 after a usage review: the built version went unused because it only
showed sessions launched inside it and showed less than their terminals):** Foreman becomes the place
to read and answer every Claude session on the machine while c11 stays the place they run. In order:
the feed (all live sessions with title, state, unread and latest reply, read from Claude's own files
with no plugin), then jump/reply/notifications beside c11, rich rendering of replies (the adoption
test) and always-on setup, then a week of daily use that decides what is removed. ptyd, the send
tray and the brief/progress/handover tools are frozen until then: nothing new is built on them.
The destination Xander set: Foreman becomes an agent on a strong model that sits between him and
the workers (briefs him, routes his answers, decides routine asks under a policy he owns), with the
deterministic board underneath it. Workspaces, macros, Codex and phone access wait. The authority for order
and for the decisions behind it is `docs/TODO/00_roadmap.md`; if the two disagree, the
roadmap wins and this paragraph gets fixed.

**This codebase is yours:** how it's built is your call, and you'll keep building on it.

## Blast radius

Everything is local. Free to run without asking: `bun test`, typecheck, builds, `fallow`,
`scripts/phase1-demo.ts` (spawns idle Claude TUIs in a temp `FOREMAN_HOME`; costs nothing until
a prompt is sent), and services under a temporary `FOREMAN_HOME`.
Ask first: anything that writes `~/.claude/` (installing the plugin user-wide, settings, hooks),
sending prompts to real Claude sessions beyond a one-line `--model haiku` smoke (this includes the
`scripts/spike/gate*.ts` probes: each runs a few haiku turns under `/tmp/fh`),
`scripts/phase2-delivery-demo.ts` (~7 haiku turns) and `scripts/phase2-exit-demo.ts` (~10), and
`foreman down --ptyd` / killing ptyd against the real `~/.foreman` (it ends every managed agent).

## Documentation map

| Doc | Open it when |
|---|---|
| [docs/reference/storage-and-identity.md](docs/reference/storage-and-identity.md) | touching journals, locks, `~/.foreman/` layout, session/run registration, the reducer or liveness |
| [docs/reference/terminal-host.md](docs/reference/terminal-host.md) | touching ptyd, the socket protocol, snapshots/replay, idle delivery (`input_state`/`submit`, readiness), Stop (`interrupt`) or `foreman run/attach/ls/kill` |
| [docs/reference/protocol.md](docs/reference/protocol.md) | touching the MCP tools/schemas (`protocol.ts`, `tools.ts`), the SessionStart contract, the skill, declared work (`work.ts`), peers (`peers.ts`) or the batch queue/claims (`delivery.ts`) |
| [docs/reference/pages.md](docs/reference/pages.md) | touching `foreman_page` / `writable`, the page listener (`page-server.ts`: reads, `PUT` writes, backups), pins (`pins.ts`, self-write suppression), the tell route / `TellGate`, the Page mode, or anything about the page origin vs the daemon cookie |
| [docs/reference/plugin-hooks.md](docs/reference/plugin-hooks.md) | touching `plugin/` or `src/hooks/`, building hook delivery / MCP / skill (verified mechanisms and namespaces), or after a Claude Code upgrade changes hook payloads |
| [docs/reference/daemon-and-ui.md](docs/reference/daemon-and-ui.md) | touching the daemon, auth, the API contract, SSE, the terminal WebSocket, the idle-delivery worker, delivery display/Retry, the send tray / Send / Pause / Stop routes, or the UI card |
| [docs/TODO/](docs/TODO/) | planning or building the next phase: start at `00_roadmap.md` |

## Debugging priors

- Session shows nothing / wrong state → is `plugin/dist/hook.js` built (`bun run build:plugin`),
  and did the hook write where the daemon reads? ptyd forces its own `FOREMAN_HOME` onto children.
- A process looks dead or reused when it isn't → start-time mismatch; it must be `TZ=UTC ps -o lstart=`.
- Hosted Claude behaves oddly (no transcript, wrong surface) → env leaked from a parent agent;
  check the scrub list in `src/ptyd/terminal.ts`.
- Foreman tools missing / "server failed" in Claude → `plugin/dist/mcp.js` not built, or bun not
  found by `plugin/bin/foreman-mcp` (it logs to stderr). A Foreman call refused with "could not
  identify this session" or prompting for permission → the PreToolUse hook didn't stamp it
  (`plugin/dist/hook.js` not built; `src/hooks/stamp.ts`).
- A batch sits queued on an idle managed session → the card's "Sent to the agent" line carries the
  idle worker's reason (writer lease held, draft in the box, dialog); nothing is typed on a guess.
- A hosted Claude never registers (no SessionStart) in a new cwd → it is sitting on the folder-trust
  dialog; accepting writes Claude's config (ask first) — run experiments in an already-trusted folder.
- ptyd "Failed to listen" → socket path over 103 bytes (long `FOREMAN_HOME`).
- Tray shows a conflict / Send refused 409 → the agent revised or resolved that item after it was
  staged (`staleReason`); remove and restage. Stop disabled → ptyd doesn't read the terminal as busy
  (`SessionView.terminal_progress`); ptyd refuses an ESC into an idle prompt by design.
- Page frame blank / 403 → pages load only from `http://localhost:<page_port>` (daemon port + 1), never
  127.0.0.1. A tell refused "without a click" → the page posted on load or a timer (the host requires
  frame focus; in CDP automation, a second tab steals it). Page clicks in automation: use CDP, not
  Claude-in-Chrome (see pages.md). A page save gets 404 → the path isn't declared `writable` (or is code,
  a dotfile, a symlink, a subfolder of a writable dir); 428/412 → it sent no / a stale `If-Match`. A batch lacks the page-edit diff → the save landed while no
  session was bound to the pin, or the pin was rebound since (Fresh/Start agent starts empty); `/clear` leaves
  the pin on the old session by design (tells get "No agent": Fresh agent).
- `submit` always `NOT_READY` after a Claude Code upgrade → the TUI layout or OSC 9;4 signal moved;
  re-run `scripts/spike/gate1-idle.ts` and fix `src/ptyd/readiness.ts` (it fails closed by design).

## Layout

- `src/shared/` — contracts and storage every process uses: journals, locks, registration, reducer,
  ptyd protocol + client, daemon API types (`api.ts`), the agent protocol.
- `src/ptyd/` — terminal host. No model or journal work here.
- `src/daemon/` — projection, evidence merge, HTTP/SSE/WS, launcher, idle-delivery worker, delivery display,
  send trays (`trays.ts`, stored in `ui/events.jsonl`), Stop (`stopper.ts`), pins and the page listener.
- `src/hooks/` — hook entrypoint, bundled into `plugin/dist/hook.js`.
- `src/mcp/` — stdio MCP sidecar, bundled into `plugin/dist/mcp.js` (MCP TS SDK v2).
- `src/cli/` — `foreman` CLI; `main.ts` lazily loads `commands/*`.
- `src/ui/` — React SPA; built to `dist/ui/` (gitignored) and served by the daemon.
- `plugin/` — the Claude plugin package (hooks, `.mcp.json`, `skills/foreman/`; its `reference.md` is
  generated: re-run `bun scripts/gen-skill-reference.ts` after schema edits). `scripts/` — exit-evidence demos; `scripts/spike/` holds
  the phase-0 gate probes and a spike plugin (real Claude; not product code). `test/` — `bun test`
  suites; `test/fixtures/fake-claude.ts` imitates Claude's input box for the submit tests.

## Load-bearing rules

1. Session journals are the only authority; SQLite, manifests and by-* maps must stay rebuildable
   from them. Never report a mutation before it is appended (and fsynced when acknowledged).
2. Hooks always exit 0; their only model-visible output is deliberate protocol context (the
   SessionStart contract, batch delivery). They store only names/paths/counts — never prompts,
   tool bodies or messages. A hook claims a batch in the journal before it prints it.
3. Unknown is shown as unknown: never treat a registry file, a silent PTY or a Stop event as proof
   of liveness or input readiness. Nothing pastes into a terminal on a guess (phase 2 gate).
4. Terminal bytes travel as base64 frames and viewers resync by snapshot; never send a raw byte
   tail as a substitute.
5. Every browser-reachable route goes through `src/daemon/auth.ts`; no permissive CORS, no secrets
   in the SPA, agent strings rendered as text only.

## Definition of done

`bun test` green (run twice for anything touching ptyd, locks or timing),
`bun run typecheck` clean, `bun run build` succeeds, `fallow audit` clean for changed files
(known false positives: daemon class members reached through `Deps`), UI changes checked in a
real browser (see the daemon doc's headless-Chrome recipe), and the doc pass done.

## Invariants

- One journal writer at a time per session (directory lock); `seq` orders events, timestamps don't.
- ptyd outlives the daemon and the browser; the daemon reconnects to ptyd and re-mirrors terminals.
- A managed session is routed by `FOREMAN_TERMINAL_ID` → SessionStart → `run.started.target`,
  then the daemon `bind`s that target onto the terminal. A Foreman tool call is routed by the
  PreToolUse hook's `session_id` → current target (`src/hooks/stamp.ts`); the model never supplies it.
  Never route by cwd or "most recent".

## Commands

```bash
bun src/cli/main.ts help      # the foreman CLI (run/attach/ls/kill/up/down/open/status/call)
bun src/cli/main.ts up        # start ptyd + foremand (logs in ~/.foreman/logs/)
bun src/cli/main.ts open      # sign the browser in (one-use 60 s link)
```
Isolate any experiment with `FOREMAN_HOME=/tmp/fh FOREMAN_PORT=7801` (keep the path short).
