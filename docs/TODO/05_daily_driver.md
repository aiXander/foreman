# Phase D · Daily driver: always on, one keystroke away, then the checkpoint

**Fourth phase of [00_roadmap.md](00_roadmap.md).** D1–D3 need only phase A and touch the CLI and
services; D4 needs phase B. Read first: [../reference/daemon-and-ui.md](../reference/daemon-and-ui.md)
(auth, sign-in) and [../reference/terminal-host.md](../reference/terminal-host.md) (services).

## Goal

Foreman is simply there. Xander never starts it, never signs in again, and reaches it with one
shortcut. Then a week of real use decides what stays.

## Steps

| Step | Work | Exit evidence |
|---|---|---|
| **D1 · On PATH** | `foreman` runs from anywhere (`bun link`, or a small shim in `~/.local/bin`). `foreman` with no arguments = make sure the services are up, then open the UI. | `foreman` from another repo opens the inbox. |
| **D2 · Starts at login** | A launchd user agent for `foremand` (and for `ptyd` only while managed terminals are still in use). It writes `~/Library/LaunchAgents/`: **ask Xander first**, and provide `foreman service install|uninstall` that adds and removes only its own file. Never restart ptyd under running agents. | After a reboot the inbox loads without a command. |
| **D3 · Stays signed in** | Today sign-in is a one-use 60 s link (`foreman open`) that sets a cookie. Keep that mechanism (rule 5), but make the cookie long-lived for this one browser profile and make `foreman open` skip the link when a valid session exists. No secret in the SPA, no weaker origin checks. Also try the UI in a c11 browser panel: its WKWebView renders the app but not xterm, which stops mattering once terminals live in c11. | A week without re-signing-in; hostile Origin/Host tests still pass. |
| **D4 · New session** | "New" in Foreman asks for a project (recent ones first) and an optional first prompt, then starts Claude **in c11** (`c11 launch-agent` or `new-panel --command`, see `c11 --help`) and selects the new session's row once it registers. Falls back to today's ptyd launch when c11 isn't running. | A session started from Foreman appears as a c11 panel and as a row. |

## The checkpoint (replaces the old plan's "one-week dogfood")

One week with Foreman open beside c11. Count, from `ui/events.jsonl` and the batch journals, no new
telemetry: replies sent from Foreman, jumps to c11, threads marked read, notifications clicked.
The test stays D23: does Xander take in more from his agents here than from terminal text?

Then decide, with Xander, what to remove. Candidates, each frozen since the roadmap:

| Candidate | Remove if |
|---|---|
| ptyd, the in-browser terminal, `readiness.ts`, `foreman run/attach` | every session ran in c11 and idle delivery worked without ptyd |
| The send tray and staged actions | no multi-answer Send was used |
| `foreman_brief` / `_progress` / `_handover`, the receipt chain's `seen`/`acted` | no project chose the full contract besides the CRM, and the thread covered the need |

Removal is its own task with its own doc pass; until then nothing new is built on these.

## Not here

Auto-update, packaging for other users, Linux, phone access.
