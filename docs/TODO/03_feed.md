# Phase A · The feed: every live session, readable, with zero cooperation

**First phase of [00_roadmap.md](00_roadmap.md); lands alone because it rebuilds the UI shell.**
Read first: [../reference/daemon-and-ui.md](../reference/daemon-and-ui.md) (daemon, SSE, auth, how to
check the UI in headless Chrome) and [../reference/storage-and-identity.md](../reference/storage-and-identity.md)
(liveness). This plan is a guideline: reach the goal the simplest way you find.

## Goal

Xander opens Foreman while a dozen Claude sessions run in c11, none launched by Foreman and none
with the plugin. He sees each one with a human title, whether it is working or finished, whether he
has read its latest reply, and that reply rendered as Markdown. Today those sessions are
"registry only" tiles with no content (`registryOnlyView` in `src/daemon/view.ts`).

## Where the data comes from (verified on Claude Code 2.1.332; both formats are private)

- **Registry** `~/.claude/sessions/<pid>.json`, already read by `src/shared/native.ts`: `pid`,
  `sessionId`, `cwd`, `name`, `status` (`busy` / `idle`), `updatedAt`, `procStart`.
- **Transcript** `~/.claude/projects/<slug>/<sessionId>.jsonl`, one JSON object per line. Find it by
  session id (`~/.claude/projects/*/<sessionId>.jsonl`); do not rebuild the slug from the cwd. When
  the session is enrolled through the plugin, the hook payload's `transcript_path` is the same file.
  Entry shapes that matter:

  | Entry | How to recognise it | Use |
  |---|---|---|
  | Title | `type: "ai-title"`, field `aiTitle`; rewritten over time, last one wins | row title |
  | Human prompt | `type: "user"`, `message.content` is a string (or text blocks), no `isMeta`, no `toolUseResult`, `isSidechain` false | thread, "you" bubble |
  | Reply text | `type: "assistant"`, `message.content[]` blocks of `type: "text"`, `isSidechain` false | thread, rendered Markdown |
  | Tool use | assistant block `type: "tool_use"` (`name`, `input`) | per-turn "N tool calls · files" line; an unanswered `AskUserQuestion` = needs you |
  | Tool result | `type: "user"` with `toolUseResult` | only to mark a tool use answered |
  | Skip | `thinking` blocks, `isMeta`, sidechain (subagent) entries, every other `type` | — |

  A turn = one human prompt and everything up to the next one. Every field is optional: an entry
  that doesn't parse is skipped, and a session whose transcript can't be read still shows its
  registry row (load-bearing rule 3: unknown is shown as unknown).

## What to build

1–3. **Done (daemon side):** transcript reader (`src/daemon/transcripts.ts`), read marks
   (`src/daemon/reads.ts`, `thread.read` in `ui/events.jsonl` keyed by Claude's session id),
   `attention()` in `src/daemon/view.ts`, the `SessionView` feed fields, `GET /sessions/:id/thread`
   (paged by turn id), `POST /sessions/:id/read` (`{upto: last_entry}`, `null` = unread) and the SSE
   `thread` event. See [../reference/daemon-and-ui.md](../reference/daemon-and-ui.md) (*The feed*).
4. **Done: the UI shell.** Three-column inbox (`Inbox.tsx` list, `Thread.tsx` centre, `CardColumn.tsx`
   right; `Overview.tsx` and `Sidebar.tsx` removed), keys `j`/`k`/`e`/`u`/`g`, auto read mark after 1 s
   focused. Map in [../reference/daemon-and-ui.md](../reference/daemon-and-ui.md) (*The UI shell*).
   Left for later phases: answering an open question from the thread, replies to external terminals.
5. **Done:** an ended registry-only session with an unread reply stays listed until read
   (in daemon memory, so not across a restart).

Design: match the existing dark theme tokens in `src/ui/styles.css`; density over decoration. The
list must stay scannable at 20 sessions on a 16:9 screen without scrolling the page.

## Traps

The daemon-side traps (transcript lag, megabyte lines, `/clear` ids) are handled and recorded in
[../reference/daemon-and-ui.md](../reference/daemon-and-ui.md). For the UI: transcripts contain
whatever the session saw, secrets included; render them as text (no HTML path), never log them.

## Exit evidence

- With no plugin installed and Xander's real sessions running: every live session shows a title and
  its latest reply; ending a turn in any of them marks it unread within ~2 s; opening it clears the
  mark; an `AskUserQuestion` left open shows under needs-you.
- One test at the strongest boundary: a recorded transcript fixture (scrubbed, including an oversized
  line, a sidechain entry and a malformed line) plus a registry row → the thread route and the
  attention value. `FOREMAN_CLAUDE_SESSIONS_DIR` already redirects the registry for tests; add the
  same for the projects dir.
- Checked in headless Chrome with a seeded home (recipe in the daemon doc).
