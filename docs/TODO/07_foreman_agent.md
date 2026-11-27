# The foreman agent: one agent between Xander and all the others

**Direction set by Xander on 2026-11-26.** Foreman evolves into an agent on a strong model (Opus or
Fable) that is the interface between Xander and the worker agents running in c11: it manages the
visual workspace, decides what needs his attention, manages the team, and sometimes decides for
him. This file is the plan for getting there in steps that are each useful alone. Read first:
[06_board.md](06_board.md) (digest and triage, the agent's senses), [02_mods_and_c11.md](02_mods_and_c11.md)
(reaching sessions in c11), [../reference/pages.md](../reference/pages.md) (agent-written HTML).

## F1 · Briefer — done

Built read-only, as approved: the briefing panel above the board and the ask box, on Opus. See *The
briefer* in [../reference/daemon-and-ui.md](../reference/daemon-and-ui.md). Open: the exit check (a
morning with 12+ sessions, Xander says whether the recommendations were right).

**Deviation: headless, not a long-lived session.** Each briefing and each question is one isolated
`claude -p` run over a fresh snapshot (no tools), not the long-lived Claude Code session sketched below.
Read-only work needs no conversation memory, and this way context never grows, there is nothing to
compact or restart, and an injected instruction has nothing to act with. Revisit at F2/F3, where acting
needs tools and a session.

**What F1 taught that matters for F2 (routing answers):**
- The snapshot carries real `SessionView` ids behind short refs, so an answer already maps to the
  right session; F2's routing can key on the briefing item's `session`.
- The recommendation is already phrased as the reply to send, and Copy is the stand-in for Send. F2
  replaces Copy with "send this", and needs an edit-before-send box: the briefer is often right on
  direction but over-specifies steps.
- The briefer catches what triage misses: on the first real run it named an idle session that was in
  fact waiting on a yes/no. Worth a "needs you, though idle" signal in triage, or letting the briefer's
  items outrank the columns.
- Models drift on length and leak internal refs into prose; caps, clipping and ref-to-title rewriting
  in `validate()` keep the UI safe. Keep that layer when the agent starts sending.

## What it is

A long-lived **real Claude Code session** (the mission's rule holds: never a replacement runtime),
started by Foreman, with a skill that makes it the chief of staff. It is built almost entirely from
parts that exist:

| Need | Existing part |
|---|---|
| Know what every agent did and wants | the feed and the digest/triage engine, exposed to it as read-only tools |
| Wake up when something happens | the batch queue: the daemon sends it an event batch when a worker finishes a turn or blocks |
| Show Xander a workspace | pages: it writes and maintains HTML (the briefing, per-project views) with its own tools |
| Talk to Xander | the thread and reply box, and tells from its page |
| Talk to workers | Claude's native `ListAgents` + `SendMessage` (reaches interactive sessions and wakes idle ones), or the c11 CLI (`send-panel`, `focus-panel`, `launch-agent`) |

The deterministic board stays underneath and must work with the foreman agent off, slow or wrong:
the agent annotates and reorders, it is never the only source of what is on screen.

## Steps

| Step | The agent may | What Xander gets | Exit evidence |
|---|---|---|---|
| **F1 · Briefer** (read-only) — **done**, headless (see above) | read digests and threads; write its briefing page | One briefing at the top of Foreman: what needs him, in order, each with the question restated in a line and a **recommended answer**; what finished; what is stuck; what is safe to ignore. A chat box to ask it anything about the team ("what is blocking the rate-limit work?"). | A morning with 12+ sessions: Xander clears his queue from the briefing alone and says whether its recommendations were right. |
| **F2 · Messenger** | send Xander's answers to workers | He answers in the briefing ("yes to 1, postgres for 2, tell the docs agent to stop"); the agent routes each answer to the right session in the right words. This is also the reply path phase B needed. | Ten answers routed, each landing in the intended session as one turn. |
| **F3 · Delegate** | answer workers itself, inside a written policy | Routine asks stop reaching him. Every decision it takes lands in a **decisions ledger** on the board with its reason and an undo/override. | A week where the ledger shows what it decided and Xander overrides fewer than he accepts. |
| **F4 · Manager** | start, brief, pause and hand over workers | "Get the rate-limit plan built" becomes agents launched in c11 with briefs, tracked to done. | Later; needs its own grill. |

Each step widens what the agent may do, so each needs Xander's go-ahead before it is switched on.

## The parts that need care

- **Authority.** A cross-session message is information to the receiving agent, never the human's
  instruction; it cannot approve work. For F2/F3 a worker must be able to trust a routed answer.
  Candidates: deliver through Foreman's batch channel, which workers already treat as the human's
  own words, with a provenance line ("from Xander via the foreman agent" / "decided by the foreman
  agent under policy X"); or teach workers, through the light contract, that the named foreman
  session speaks for Xander within stated limits. Spike both; a worker that ignores routed answers
  kills the idea.
- **Delegation policy (F3).** A plain file Xander owns: what the agent may decide (reversible,
  low-impact, already inside the worker's mandate: naming, which of two equivalent approaches, "yes
  continue") and what always reaches him (anything one-way, shipping, spending, deleting, security,
  scope changes, permission prompts, anything a worker marked blocking). Default when unsure:
  escalate with a recommendation.
- **Injection and blast radius.** The agent reads text written by every worker, and workers read
  the web, mail and repos. An instruction hidden in a transcript must not become a command to all
  sessions. So: it reads digests and threads as data through tools, never as its own instructions;
  in F1 it has no way to act; from F2 on, everything it sends is logged, rate-limited and visible;
  it never answers permission prompts and never runs ship commands; it holds no secrets.
- **Cost.** A strong model watching dozens of agents continuously would burn usage. It is
  event-driven (woken by batched worker events), reads digests first and a thread only when it must,
  and compacts or restarts on a schedule with its state in files (the briefing, the ledger, notes
  per project), the way the CRM agent restarts through Fresh agent.
- **Staying in the loop.** A manager that hides everything makes Xander lose track of his own
  projects. The briefing always shows the count of what was handled without him and links to it.

## Order

F1 is built; next is its exit check with Xander. F2 replaces most of phase B's reply work. F3 only
after F2 has run for a while.

## Decisions (approved by Xander 2026-11-26)

1. **Model and spend:** Opus for the foreman session, woken by events with a floor between wake-ups
   (e.g. at most one briefing refresh every few minutes). Fable only if Opus's recommendations
   prove too weak.
2. **F1 before any acting:** the agent ships read-only first, even though the destination is F3.
3. **The policy file is his to write:** a first draft comes with F3, he edits it.
