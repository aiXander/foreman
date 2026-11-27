# The board: manage dozens of agents without reading them

**Inserted after phase A of [00_roadmap.md](00_roadmap.md) on 2026-11-26, ahead of phases B–D.**
Read first: [../reference/daemon-and-ui.md](../reference/daemon-and-ui.md) (the feed, the UI shell).

## Why (Xander's verdict on the first inbox)

"A worse copy of c11: walls of text, no colours, and every active session trying to grab my
attention." The feed made sessions readable, but reading was still the only way to learn what
happened, and "unread" made every finished turn equally urgent. The product is not a transcript
viewer. It is the layer that lets one person run dozens of agents by telling him, per session and
at a glance: **does this need me, for what, and can I clear it without opening it?**

## The model — done

Digest per finished turn (heuristic by default, model opt-in), triage (`blocked` → `decide` →
`review` → `working` → `idle`, stale after `Settings.stale_after_hours`) and working facts (`task`,
`doing`, `turn_started_at`, `turn_tools`) are served on every `SessionView`; settings at
`GET/PUT /api/v1/settings`. Done — see the board part of *The feed* in
[../reference/daemon-and-ui.md](../reference/daemon-and-ui.md).

## The screen — done

Board at `#/` (columns by triage, Idle strip, per-project hues, clear / clear all, keys), session view
with the brief first and the latest reply clamped, a rail to hop sessions, and a settings popover.
See *The UI shell* in [../reference/daemon-and-ui.md](../reference/daemon-and-ui.md).
Open: check it against real digests and triage once the daemon side lands (built against fixtures);
whether Clear should also be offered on Blocked cards that are only an open question.

## Security — done

The summariser's isolation and fallback are in the same reference section.

## Open after the first build

- Whether the heuristic digest is good enough or model digests should be on by default.
- Answering an ask from the card (needs phase B's reply path).
- A per-project roll-up line ("3 need you, 5 working, 2 to ship").
