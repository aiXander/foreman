# Foreman roadmap: from dashboard-you-must-move-into to inbox beside c11

**Written 2026-11-26 after a usage review. This file is the authority for direction and build order.**
It replaces the order in [00_vision_analysis_and_plan.md](00_vision_analysis_and_plan.md), which stays
as the record of the contracts behind built phases 1–3 (code comments cite its § numbers). Where this
file reverses a decision recorded there (D-numbers), it says so under *Decisions*; Xander approved
all five on 2026-11-26.

## Why the built version went unused

Evidence, from `~/.foreman` and Claude's own registry on 2026-11-26:

- Foreman saw **5 sessions in two months**, all CRM page trials. Their journals hold 4 briefs, 0 progress
  updates, 0 handovers, 0 questions. No coding session ever ran in it. The daemon last ran on 2026-10-22.
- On the same machine **12 Claude sessions were live** (6 in motherbrain, 5 in the vault), all started in
  c11. Foreman lists them as "registry only" tiles that say `me-02 · Idle at prompt · 24 h ago` and
  nothing else.

Causes, in order of weight:

1. **It sits on the wrong side of the terminal.** A session only gets a card if it is launched inside
   Foreman, which means working in an xterm in a browser tab instead of c11. The plugin was never
   installed user-wide (it would have taxed every session, see 3), so real work stayed invisible.
2. **The card shows less than the terminal does.** The agent's replies appear nowhere in the UI. The
   managed contract even forbids the terminal summary and replaces it with a ≤ 250-word form. Xander's
   global instructions already make terminal recaps rich and structured, so the card is a lossy copy.
   The mission says "take in more than terminal text"; the build delivered less.
3. **Everything on the card needs the agent to cooperate.** Nine tools, a UUID per call, revisions,
   two-step acks. Agents skipped most of it (see the counts above), and an empty card reads
   "The agent hasn't declared a brief yet."
4. **Steering is a ceremony.** Click → staged in a tray → Send → a five-state receipt chain, where the
   terminal is type + Enter.
5. **There is no command-centre view.** The overview is a grid of lamps: no content, machine names
   (`session 47e6da18`), a "need you" counter that ignores the agent's own blocking questions, no
   unread state, no notifications. The inbox was scheduled last.
6. **Starting it is friction.** Two commands and a 60-second sign-in link, no autostart.

The engineering is sound (129 tests pass, the 7-check hosting demo passes on Claude Code 2.1.332).
The effort went into trustworthy delivery before the reading experience was proven.

## The new shape

**Foreman is the place to read and answer every Claude session on the machine; c11 stays the place
they run.** Three rules replace "the agent fills in a card":

1. **Zero cooperation.** Every live Claude session shows up with a real title, state and its latest
   reply, with no plugin and no protocol, read from Claude's own registry and transcript files.
   The plugin and the `foreman_*` tools become optional enrichment, never a precondition.
2. **The agent's own words are the content.** The centre of the screen is the session's conversation
   (prompts and replies), rendered richly: tables, diagrams, images, file links, and agent-written
   HTML shown inline. That is how HTML replaces terminal text; structured fields are a garnish.
3. **One click each way.** Click a session → its c11 panel has focus. Type a reply in Foreman → it
   reaches the session whether it is busy or idle. Foreman no longer needs to host the terminal.

Screen (16:9): the landing view is a **board** of compact session cards in triage columns (blocked →
decide → review → working), each card a digest, never transcript text ([06_board.md](06_board.md)).
Opening a card shows a brief first, the conversation below it, a reply box, and its page or card
extras. Keyboard-first. A fourth rule follows from the first build: **reading is the fallback, not
the interface**; the board must say whether a session needs Xander, and for what, without it.

What Claude Code now does natively, and what that leaves for Foreman (docs checked 2026-11-26):
`claude agents` lists *backgrounded* sessions with a one-line summary, and Remote Control reaches one
session from a phone. Neither shows interactive terminal sessions together, renders their replies
richly, or shows agent-built HTML. Hook payloads now carry what Foreman needs: `Stop` has
`last_assistant_message`, `Notification` types name permission and input waits, and every event has
`transcript_path` (verified on 2.1.332).

## Build order

| Phase | Spec | What Xander gets | Depends on |
|---|---|---|---|
| **A · The feed** | [03_feed.md](03_feed.md) | Open Foreman, see all live sessions with title, state, unread and the latest reply. No install. | — |
| **A2 · The board** | [06_board.md](06_board.md) | The landing view becomes a triage board: a digest per finished turn (outcome, asks, what to ship), columns Blocked · Decide · Review · Working, colour by column and project. Added after Xander's verdict on the first inbox: "a worse copy of c11, walls of text". | A |
| **F · The foreman agent** | [07_foreman_agent.md](07_foreman_agent.md) | **The destination (Xander, 2026-11-26):** a strong-model agent between him and the workers. F1 a read-only briefing with recommended answers (built; exit check open), F2 routes his answers to workers, F3 decides routine asks under a policy he owns, F4 manages the team. F2 replaces most of B's reply work. | A2 |
| **B · Beside c11** | [02_mods_and_c11.md](02_mods_and_c11.md) | Click → c11 panel; reply from Foreman to any session; "needs you" for permission prompts and questions; desktop notifications. | A |
| **C · Rich output** | [04_rich_output.md](04_rich_output.md) | Replies render with tables, diagrams, images and links; agent-written HTML opens inline. The adoption test. | A |
| **D · Daily driver** | [05_daily_driver.md](05_daily_driver.md) | `foreman` on PATH, starts at login, stays signed in, new sessions open in c11. Then the one-week checkpoint. | A (B for launch) |

A is the foundation and rebuilds the UI shell, so it lands first and alone. After it, B, C and D touch
different files (hooks/delivery, the renderer, the CLI/services) and can run in parallel. Pages
([01_pages.md](01_pages.md): the CRM trial's live exit check, point-at-element, the starter page)
continue independently and keep working unchanged.

**Frozen, not deleted, until the checkpoint:** ptyd and the in-browser terminal, the send tray, the
receipt chain, `foreman_brief` / `_progress` / `_handover`. They work and are tested; nothing new is
built on them. The checkpoint (spec 05) decides what is removed.

**Still out of scope:** workspaces, macros, launch-next, Codex, phone access, session history search.

## Decisions (approved by Xander 2026-11-26; each reverses or relaxes a recorded decision)

| # | Decision | Reverses | Why |
|---|---|---|---|
| 1 | **Light contract by default.** The SessionStart contract shrinks to a few lines: no mandatory brief/progress/handover/acks, the terminal summary is always written. The full protocol stays available per project (the CRM agent keeps it). | D15, D19, most of §8.3 | Causes 2 and 3 above; and it must precede any user-wide install. |
| 2 | **Install the plugin user-wide** (writes `~/.claude/`), after 1 ships. | the standing "ask first" | Hooks give exact needs-you states and the reply path for c11 sessions. |
| 3 | **c11 is the terminal; ptyd is frozen.** Jump and idle delivery go through c11 (or a Claude Code mod), not Foreman's PTY host. | D3, D4 | Cause 1. `c11 focus-panel` and `c11 send-panel` exist. |
| 4 | **A typed reply or a single clicked answer sends at once** (with a short undo), no tray staging. The tray stays only for answering several items in one go. | D11 | Cause 4. |
| 5 | **Foreman reads Claude's transcript files** (read-only, on this machine, nothing copied into Foreman's storage). | plan §16 "no transcript copying" (kept: reading is not copying) and the README's "never your prompts" wording | It is the only zero-cooperation source of what the agent said. |

Load-bearing rule 2 in `CLAUDE.md` (hooks store only names, paths and counts) is **kept**: the feed
reads content from Claude's files at display time and stores none of it.
