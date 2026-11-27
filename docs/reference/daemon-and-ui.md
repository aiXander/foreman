# Web daemon (foremand) and UI

`foremand` projects the session journals, merges them with ptyd and Claude-registry evidence,
and serves the React UI, a JSON API, an SSE stream and an authenticated terminal WebSocket.
Open this when touching `src/daemon/`, `src/ui/`, the API contract, auth, or session state display.
The page listener, pins, the tell route and the UI's Page mode are in [pages.md](pages.md).

## Where it lives

| File | Role |
|---|---|
| `src/shared/api.ts` | **The** daemon ⇄ browser contract (`SessionView`, SSE `StreamEvent`, WS frames). UI imports it directly. |
| `src/daemon/auth.ts` | Host allowlist, exact-Origin checks, CLI bearer (`secrets/ui-token`), signed cookie, one-use launch tokens. |
| `src/daemon/projection.ts` | Disposable SQLite projection: folds journals, stores per-session byte offset, FSEvents watch + 1 s poll. Bump `SCHEMA_VERSION` whenever `JournalState`'s shape or fold rules change (it stores the fold as JSON; v2 added `work`, v3 batch corroboration + cancel `by`, v4 cancelled batches drop their item receipts, v5 `page`/`page_event` + batch `via`, v6 page `writable`, v7 batch `edits`). |
| `src/daemon/view.ts` | Evidence merge → `SessionView`: journal state + ptyd terminal + registry row. Capability labels live here. |
| `src/daemon/hub.ts` | Current views, 2 s registry poll, 30 s staleness tick, SSE ring (`<epoch>:<cursor>` ids), ptyd bind sync. |
| `src/daemon/terminals.ts` | `PtydLink` (control connection, terminal mirror, `bind` CAS), managed launcher, `launchOptions()` from `claude --help`. |
| `src/daemon/server.ts` | Hono routes, SSE, static `dist/ui` with CSP, WS proxy (one ptyd connection per browser viewer). |
| `src/daemon/idle-worker.ts` | `IdleWorker`: types queued human batches into idle managed terminals (ptyd `input_state` → `claimNext("idle_submit")` → `submit` → `settle`); keeps a per-session "why not typed" reason. |
| `src/daemon/trays.ts` | `Trays`: the per-session send tray in `ui/events.jsonl` (`tray.set` = whole tray at a new revision), `put` / `send` / `view`, crash reconcile, unsent counts for badges. |
| `src/daemon/transcripts.ts` | `Transcripts`: finds and tails Claude's own transcript per session (title, latest reply, last 30 turns, open `AskUserQuestion`) and serves the thread route. See *The feed* below. |
| `src/daemon/digest.ts` | `heuristicDigest`: the pattern table that turns a final reply into a `Digest`; `clipDigest` enforces the contract's caps (also on model answers). |
| `src/daemon/isolated.ts` | `runIsolated`: the one `claude -p` run over untrusted text (no tools/MCP/plugins, env allowlist, neutral cwd, stdin only, kill timer), shared by the summariser and the briefer. |
| `src/daemon/summarizer.ts` | `Summarizer`: opt-in model digests (see *The board* below). |
| `src/daemon/briefer.ts` | `Briefer`: the read-only briefing + ask box (see *The briefer* below). UI: `components/Briefing.tsx`. |
| `src/daemon/reads.ts` | `ReadMarks`: the human's read mark per thread, a `thread.read` event in `ui/events.jsonl` keyed by Claude's session id (entry uuid only). |
| `src/daemon/stopper.ts` | `StopControl`: Stop → ptyd `interrupt`, then watches `input_state` for the leftover draft (`SessionView.stop`). |
| `src/daemon/delivery-view.ts` | `SessionView.delivery` summary (queued / held / why waiting / unseen / old run) and `BatchView`s for the detail route; orphan detection. |
| `src/cli/commands/{daemon,up,down,open,status}.ts` | Service lifecycle; `open` mints a launch link with the bearer secret. |
| `src/ui/` | React 19 + Vite + Tailwind 4 SPA (hash routes), landing on a board; map in *The UI shell* below. `live.ts` = snapshot + SSE (`threadRev` bumps on a `thread` event); `components/TerminalPane.tsx` = xterm over the WS. Card sections: `Work.tsx` (brief/progress/handover), `Items.tsx` (needs-you, decisions, receipts), `Tray.tsx` (`useTray` staging + the "Message the agent" box), `Controls.tsx` (Pause/Stop), `Deliveries.tsx` (sent batches); `useCardData.ts` fetches what a card shows, for the card column and `SideCard.tsx` (the card beside a page). |
| `src/ui/styles.css` | The look: dark-only tokens (`--ground/panel/ink/line/accent`, `--sig-*` state colours) mapped into Tailwind, plus shared classes — `.btn` (`-sm`/`-primary`/`-on` = staged choice/`-link`), `.field`, `.surface`, `.chip`, `.eyebrow` (section label), `.seg`, `.kbd`, `.enter` (mount fade). Any element with `data-state="<ActivityState>"` sets `--sig`, which `.lamp`, `.strip` (state-tinted card) and `.sig-text` read; `.lamp[data-attn="unread"]` is the violet unread mark; batch statuses and item kinds borrow it through small tone maps. Reuse these instead of one-off utility stacks. |

## Behaviour worth knowing before changing it

- **Auth:** every request needs Host `127.0.0.1:<port>` and, if an `Origin` is sent, an allowed one
  (daemon origin + `config.extra_origins`). API needs bearer or cookie; cookie mutations and WS
  upgrades need an exact Origin. The cookie is `nonce.HMAC(ui-token)` — stateless, survives daemon
  restarts. Launch tokens live 60 s, in memory, single use; `/auth/launch` 303s to `/` to drop it.
- **State honesty (`view.ts`):** managed + ptyd has the terminal → process from ptyd; ptyd up but
  terminal unknown → dead; otherwise registry row, then hook-recorded PID; else `unknown`. No hook
  evidence for 10 min without a verified-live process → `unknown`. Registry-only discoveries are
  listed only when PID + start time verify live.
- **SSE:** first connect passes `?after=<epoch>:<cursor>` from the snapshot (browser reconnects
  send `Last-Event-ID`); outside the retained 1000-event ring or across a daemon restart the
  stream sends `resync_required` and the UI refetches.
- **Terminal WS:** the daemon buffers ptyd pushes until the attach reply so `hello` (with
  `last_seq`) always arrives first — the UI suppresses query replies for output ≤ that seq.
  Frames per viewer are serialized; a browser with > 1 MiB buffered is closed (4000) to resync.
- **Browser writer lease = keyboard focus** (`TerminalPane.tsx`): no control buttons. Focusing the
  xterm sends `takeover` (input typed before the `control` reply is still sent — the per-viewer frame
  chain orders it after the takeover); blur releases after 200 ms. Opening the terminal view focuses
  it. So a background tab or the card view never holds the lease and never blocks idle delivery.
- **Launcher:** argv built server-side (never shell) via `managedClaudeArgv` (plugin dir unless
  user-installed, `--allowedTools=` for the Foreman tools — see [protocol.md](protocol.md)); model/effort validated against the
  installed CLI (`--help` only quotes *example* aliases, so a known alias set is merged in).
  The prompt goes after `--`.
- Model: SessionStart rarely carries it; `view.ts` falls back to `--model` in the terminal argv.
- **Idle worker** (plan §9.2, queue rules in [protocol.md](protocol.md)): eligible = managed, live
  terminal whose ptyd `target` equals the session's current target, OSC 9;4 `idle`, head batch
  deliverable. Poked on every hub recompute plus a 1 s tick; one in flight per terminal; 1 s backoff
  after a not-ready reading or a refused submit. A viewer holding the writer lease, a draft or a
  dialog → no claim, reason shown. Pause at the head → claimed on the idle route = mooted, never
  typed. ptyd errors that guarantee nothing was written (`NOT_READY`, `CONFLICT`, `EXITED`,
  `NOT_FOUND`, `FORBIDDEN`, `LIMIT`) settle `failed`; anything else (a lost connection, an
  unconfirmed paste) settles `uncertain`. Observed sessions are never typed into (D10).
- **Delivery display:** `SessionView.delivery` (null when nothing is pending) carries a plain-words
  `waiting` reason (busy → next tool call / turn end; observed idle → next active hook; lease/draft/
  dialog from the worker; permission prompt from hooks). An unsettled attempt whose claimer's
  PID + start time is dead shows as `orphaned` (cached once dead). `GET /sessions/:id` adds
  `batches` (newest first, exact text, attempts, receipts, `retryable`, `warning`);
  `POST /api/v1/sessions/:id/batches/:batch/retry` decides against the journal (not the projection).
  The card's "Sent to the agent" section is `src/ui/components/Deliveries.tsx`.

## Steering: tray, Send, Pause, Stop (plan §9.1)

Every steering route decides against the session journal (`foldJournal(readAll())`), never the
projection; all are cookie + exact-Origin (or bearer) like other mutations.

| Route | Does |
|---|---|
| `PUT /sessions/:id/tray` `{expected_revision, actions}` | Replace the staged actions (stale revision → 409). One staged action per item (the UI replaces), no `pause`, ≤ 20, rendered ≤ 16 KiB, no action id that already went out. Mints the tray's `batch_id` when it becomes non-empty. |
| `POST /sessions/:id/send` `{batch_id, tray_revision}` | `createBatch` (durable, validates run + item revisions; a stale item → 409 with `field` = its action id, nothing written), **then** clears exactly the sent action ids (newer edits stay). Same `batch_id` again = replay, only finishes the clear. |
| `POST /sessions/:id/pause` `{batch_id}` | A `kind:"pause"` batch (action id = batch id). Observed + no turn running (hook state not working/permission/input) → 409 "Already idle" up front. Managed idle is left to the idle worker, which moots it. |
| `POST /sessions/:id/stop` `{request_id}` | Managed only, terminal live and routed to the current target → ptyd `interrupt` (one ESC, busy only; see [terminal-host.md](terminal-host.md)). |
| `POST …/batches/:batch/cancel` · `…/retarget` `{batch_id}` | Cancel any `queued` batch (`by:"human"`); retarget an earlier run's queued send (rules in [protocol.md](protocol.md)). |
| `POST /sessions/:id/tell` `{batch_id, pin_id, text, context?}` | A page's click as one `note` batch, no tray (see [pages.md](pages.md)). It and Send take the session's pending page-edit diff (`PageEdits.take`) and clear it only once the batch is durable and not a replay. |
| `POST /pins/:pin/agent` `{request_id}` | Start agent / Fresh agent: launch a managed Claude in `pin.cwd` that remounts the page, then SIGTERM the old bound agent's managed terminal → `{terminal_id, previous: ended\|not_managed\|none}` (see [pages.md](pages.md)). |
| `POST /sessions/:id/items/:item/reviewed` `{revision}` | `item.reviewed` for a decision at that exact revision (a local review; the agent is not told). |

- **Tray storage:** `ui/events.jsonl` under its own lock (`ui/.write-lock`), durable appends, read
  through a size/mtime cache (hub recomputes ask for unsent counts on every change). Crash between
  commit and clear: any staged action whose id is already in a batch, or a tray `batch_id` that already
  exists, is **reconciled** (dropped / re-minted) and written the next time the tray is read. The file is
  never compacted yet (each edit appends the whole tray, ≤ ~20 KiB).
- **Preview = frozen text:** `TrayView.preview` is `renderBatch` over the same state `createBatch` uses,
  so a Send without conflicts freezes exactly it. `TrayView.blocked` says why Send is refused (ended
  session, conflicts); an empty tray is not blocked. The **message box** (top of the tray) stages its
  text as a `note` on top of what is staged and Sends the whole tray in one go (⌘↵ or Send); Stage keeps
  it for later.
- **Session detail** also carries `work` (brief, progress, items with `actionable`, handover) and `tray`.
  `SessionView` adds `unsent` (shown on the board card), `terminal_progress` (ptyd's OSC 9;4
  reading; Stop is enabled only on `busy`) and `stop` (`{at, draft}` until the next turn starts).
- **Stop's draft:** `StopControl` polls `input_state` (0.5 s for 10 s, then 2 s, ≤ 30 min) and sets
  `draft` while ptyd reports "input box holds a draft"; the card shows it with an "Open the terminal"
  link. Nothing clears it; the idle worker's own reason (draft) holds delivery meanwhile.
- **Card order** (right column, `CardColumn.tsx`): status + Pause/Stop → the session's page (link to
  the Page view) → brief/progress (bar, ETA, confidence, now, checklist, quiet after 20 min) →
  needs-you items → decisions (Mark reviewed, Revisit) → deliverables/notes → closed → handover → sent
  batches (Retry / Move to current run / Cancel, per-action receipts, terminal link) → details and
  activity (collapsed). The message box + send tray sit under the thread instead.
- **Agent Markdown (plan §16):** agent replies, the handover summary and item details render through a
  hand-written GFM subset (`src/ui/markdown.ts` → `components/Markdown.tsx`: headings, nested and task
  lists, quotes, tables, rules, fenced code with a language, strikethrough, links and bare URLs; code is
  coloured by `src/ui/highlight.ts`, a regex tokenizer whose tokens render as spans, and `diff` blocks by
  line); item summaries get the inline part only. Hand-written rather than a library so it keeps its
  leniencies (link targets with spaces, newlines kept as breaks) with no dependency; quote, list and
  inline nesting are depth-capped so hostile input can't overflow the stack. Styles: the `md-*` section
  at the end of `styles.css` (tables and code scroll inside their own box). It parses to data rendered as
  React text nodes — no HTML path exists, raw HTML stays literal, and only absolute http(s) targets
  become links (new tab, `noopener noreferrer`); anything else shows as `label (target)` text. Every
  other agent field is plain text. Tests: `test/markdown.test.ts`; checked in headless Chrome.

## The feed: Claude's transcripts

Every live session, plugin or not, gets `title` / `preview` / `attention` / `last_turn_at` and
`GET /sessions/:id/thread` (paged by turn id) from `~/.claude/projects/*/<sessionId>.jsonl`
(`FOREMAN_CLAUDE_PROJECTS_DIR` redirects it, like `FOREMAN_CLAUDE_SESSIONS_DIR` for the registry).
The hub tails live sessions (and ended ones still unread) on a 1 s tick and streams `thread` on change.
`attention()` in `view.ts` is the only place attention is decided. Pinned by the `feed` test in
`test/daemon.test.ts`.

- **Content is never stored.** Transcripts hold whatever the session saw, secrets included: the
  thread lives in daemon memory, travels only over authenticated routes, is never logged, journaled
  or put in SQLite. Read marks store an entry uuid, nothing else.
- **Private format, every field optional.** Unparseable lines are skipped; a missing transcript
  leaves the registry row as it was (`available: false`). Sidechain (subagent) entries, `isMeta`,
  thinking blocks and Claude's own wrapper prompts (`<command-name>`, `<system-reminder>`, …) are
  dropped. Re-verify after a Claude Code upgrade if titles or turns go missing.
- **Lines can be megabytes** (tool results with file bodies): `readLines` caps each line at 512 KB
  and skips longer ones without holding them; files are read in 64 KB chunks, never whole.
- **The transcript lags the registry's `status`.** For 1.5 s after the file last changed a session
  reads as `working`, so a just-ended turn isn't shown as read/quiet before its reply lands.
- Read marks are keyed by Claude's session id, so a registry-only row that later enrolls keeps its
  mark; `/clear` / `--resume` start a new id and thus a new, unread thread. A registry-only row
  that ends while unread stays listed (in memory only, so not across a daemon restart) until read.

### The board: digest, triage, working facts

- **Digest** (`Digest`, the latest reply boiled down): `transcripts.ts` memoises `heuristicDigest` per
  reply uuid; it is derived, never stored. Rules live as one pattern table at the top of `digest.ts`
  (headline = leading sentence; asks = items under ask headings + closing-part questions that end
  their line; ship = `! cmd` lines and ship-section commands; notes = Security/Caution labels and
  failure warnings). Tuned on real recaps; pinned by `test/digest.test.ts`.
- **Triage** is decided only by `triage()` in `view.ts`, on top of `attention()`: needs_you → `blocked`,
  working → `working`, read → `idle`; an unread finished turn is `idle` once older than
  `Settings.stale_after_hours`, else `decide` when its digest asks, wants a command run, failed or
  asks a question, else `review`. `doing` is built from the tool name and a file path only (never
  input bodies). Pinned by the `feed` test.
- **Settings** (`GET/PUT /api/v1/settings`) persist in `config.json` beside the other keys
  (`loadSettings`/`saveSettings` in `src/shared/config.ts`, one validator per key; unknown keys are
  dropped); the Hub holds the live copy.
- **Model digests** (off by default; they spend usage): only `decide`/`review` turns are queued, one
  run at a time, debounced, cached by entry uuid in `cache/digests.json` (0600, disposable). The
  heuristic digest is served until a model one lands, and stays on any failure, timeout or malformed
  answer (a failed entry isn't retried until restart). Isolation, because the reply is untrusted:
  `isolated.ts` (`claude -p --model haiku --tools "" --strict-mcp-config --safe-mode
  --disable-slash-commands --no-session-persistence`, an env allowlist with no parent-agent or Foreman
  variables, cwd `cache/<name>/`, text on stdin only, a SIGKILL timer); the reply sits in a `<reply>`
  envelope it cannot close, output parsed as JSON and clipped. `--bare` is not used: it skips keychain
  reads and breaks OAuth. Pinned by `test/summarizer.test.ts`.
- **Trap: print-mode runs register in Claude's registry as `kind: "interactive"`.** Only
  `entrypoint` (`sdk-cli`) tells them apart; the Hub drops `sdk*` rows, or every summariser run
  would show up as a session.

### The briefer (F1 of [../TODO/07_foreman_agent.md](../TODO/07_foreman_agent.md))

A strong model writes one note above the board: a headline, the items that need the human in order
(ask restated, "I'd answer: …", why, confidence, reversible), done / stuck one-liners, a count safe to
ignore; plus an ask box about the team. Read-only: nothing it says reaches a session.

- **Headless per wake-up, not a long-lived session.** Each briefing or question is one `runIsolated`
  call (`Settings.briefing_model`, default `opus`) on a fresh snapshot; state is the cached briefing and
  the last 6 Q&A in memory, so no context grows and nothing needs compacting. Measured on 12 real
  sessions: an 11k-char snapshot, ~14 s per briefing, ~11 s per answer.
- **Snapshot** (`Briefer.compose`): sessions most urgent first with short refs (`S1`…); for
  blocked/decide/review the latest reply clipped to 6,000 chars within a 120k total; working = task +
  doing; idle = title + headline (≤ 80); plus the previous briefing's items marked cleared / moved on /
  still open. It is JSON with every `<` escaped, inside `<snapshot>`; the system prompt calls it data
  written by other agents. Hostile text can at worst produce a misleading sentence: the argv is fixed,
  no tools exist.
- **Output** is strict JSON, validated in `validate()`: refs mapped back to `SessionView` ids (unknown
  dropped, one item per session), priorities renumbered, every string flattened and clipped, a ref the
  model leaves in prose replaced by the session title. The UI renders it as text; only ask-box answers
  go through the safe `Markdown` component.
- **When it runs** (`observe()`, called on every Hub recompute and when an SSE client connects):
  `briefing: "auto"` runs when the sorted set `id:triage:digest entry` of blocked/decide/review
  sessions differs from the cached briefing's `basis` and from the last attempt, at least
  `briefing_min_minutes` after the last start, one run at a time, and **only while an SSE subscriber
  exists** (nobody looking = no spend). `manual` = only `POST /briefing/refresh` ("Brief me", ≥ 20 s
  apart). `off` refuses refresh and ask. A failed attempt is not retried until the set changes.
- **State and routes:** `GET /api/v1/briefing` → `BriefingState` (briefing, running, error, `moved`
  ids, `stale` = basis differs from now, qa, mode); every change streams as SSE `briefing`.
  `POST /briefing/refresh` (202), `POST /briefing/ask {question}` (synchronous, one at a time, 10 per
  10 min, 409/429/502 with a sentence). All under `/api/*` auth. The latest briefing persists in
  `cache/briefing.json` (0600, disposable) so a reload shows it at once; a failure keeps it and sets
  `error`.
- **Traps:** the Hub resolves `claude` from `config.json` (`resolveClaude`), not from the config passed
  to the server, so a test that starts a Hub and opens `/events` with the default `auto` would spend real
  model usage; the server tests pin `claude_executable: /usr/bin/true` in their temp `config.json`.
  Print-mode runs register as sessions (see the summariser trap above), filtered by `entrypoint`.
- Pinned by `test/briefer.test.ts` (isolation and hostile text, validation and clipping, cache, failure
  keeps the previous briefing, the auto rules).

## The UI shell (board)

`App.tsx` owns routes (`#/` board, `#/s/<id>`, `#/t/<terminal>`, `#/page/<pin>`, `#/launch`), the
project filter (`localStorage` `foreman.project`), the board selection and the optimistic clear.

| Piece | Component | Shows |
|---|---|---|
| Top bar (every route) | `components/TopBar.tsx` | Logo (→ board), the count line per column, project filter chips, pinned pages, Launch, the settings gear (`Settings.tsx`, `GET/PUT /settings`; a 404 shows a plain sentence). |
| Briefing (`#/`, above the board) | `components/Briefing.tsx` | The briefer's note (see *The briefer*): slim line when off, empty or folded (`localStorage` `foreman.briefing.open`); items open their session; Copy the answer; the ask box at the bottom. The headline's serif is its own voice; violet marks only the briefer speaking. |
| Board (`#/`) | `components/Board.tsx` | Columns Blocked · Decide · Review · Working by `triage`, Idle as a strip of pills that opens into a list. Card = title, project tag, age, then the column's content: blocked → `triage_reason`; decide/review → `Digest` pieces; working → `task`, `doing`, ticking elapsed, `turn_tools`; no digest → `preview`, then `triage_reason`. No transcript text. |
| Digest pieces | `components/Digest.tsx` | Outcome mark, asks, ship chips (copy), notes, `SourceTag` (rules/AI), `Elapsed`, and `DigestPanel`: the brief at the top of a session. Digest strings are plain text, never Markdown. |
| Session (`#/s/<id>`) | `components/Rail.tsx` + `SessionPage.tsx` → `Thread.tsx` | Rail = board order, two lines per session (marks only under 1400 px). Thread = `DigestPanel` first, then the conversation; the latest reply is clamped behind "Read the full reply", earlier turns collapsed. Transcript text becomes Markdown only in `Thread.tsx`'s `Reply`. Reply box = `Tray` when steerable. |
| Right | `components/CardColumn.tsx` | Only when `hasCard()`: declared work, sent batches or a page (see *Card order*). |

- **Colour, two systems never mixed** (`styles.css`, board section): `data-col="<triage>"` sets `--col`
  (Blocked coral, Decide amber, Review violet drawn flat, Working green); only Blocked and Decide cards
  get tinted surfaces. `--proj-h` from `board.ts` `hueStyle()` sets a per-project hue for card edges,
  tags and dots: `assignHues()` (called by App as projects change) picks a slot from a 7-hue palette
  by name hash, moving to the next free slot on collision, so a handful of projects never share a hue.
- **Clear** = mark read: `App.clear` fetches `…/thread?limit=1` for `last_entry`, posts `…/read`, and
  meanwhile `board.ts` `triageOf()` shows the card as Idle while its `lastMoved` is the one cleared (a
  failed mark puts it back). Opening a thread auto-marks it read after 1 s focused (`Thread.tsx`
  `useAutoRead`); `markRead(id, null)` (`u`) keeps it unread until it is closed.
- **Keys** (skipped by `format.ts` `isTyping` in inputs and xterm). Board (`Board.tsx` `useBoardKeys`):
  `h/j/k/l` or arrows move, `e` clear (selects the neighbour), `Enter`/`o` open, `g` first
  blocked/decide, `Esc` deselect; `b` folds/opens the briefing, `/` jumps to its ask box. Session (`App.tsx`): `j`/`k` along the rail, `e` read + next session
  that wants you, `u` unread, `g`, `Esc` back to the board, `` ` ``/`t` terminal. The view mode
  belongs to one session: moving to another opens its thread.
- Cards that change column glide there (`useFlip` in `Board.tsx`: rects read during render, a
  transform animation after commit; a column's own scroll never animates).
- Checking it before the daemon has data: build to a scratch `--outDir`, serve it statically and
  answer every `/api/v1/*` over CDP (`Fetch.enable`) from fixtures; nothing in the repo fakes them.

## Verifying the UI

`scripts/phase1-demo.ts` covers the API/WS path with real Claude. For the browser itself, drive
headless Chrome over CDP (launch → sign in via `foreman open --print` → evaluate `.xterm-rows`
text / `Page.captureScreenshot`). The c11 embedded browser (WKWebView) signs in and renders the
app, but its xterm rows stayed empty and its screenshot/eval fail under the page's strict CSP —
use Chrome for terminal checks. Card states that need batches (queued, uncertain, Retry) can be
seeded without a model: `registerSessionStart` + `createBatch` + `claimNext`/`settle` against
`FOREMAN_HOME=/tmp/fh`, then open `#/s/<session>`. Declared work comes from `callTool(..., {source:"cli"})`.
For Pause/Stop, create the ptyd terminal with `test/fixtures/fake-claude.ts <record> working` (a fake TUI
mid-turn; an ESC ends it and leaves a draft) and register with its `FOREMAN_TERMINAL_ID`.

## Dev

`bun run dev:ui` (Vite on :5173, proxies `/api` + `/auth` with WS to :7717) needs
`"extra_origins": ["http://localhost:5173"]` in `~/.foreman/config.json`; sign in by opening the
`foreman open --print` link with its host swapped to `localhost:5173` (cookies are per host). Production: `bun run build:ui`
→ `dist/ui`, served by the daemon.
