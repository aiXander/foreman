# Phase C · Rich output: the reply is the interface

**Third phase of [00_roadmap.md](00_roadmap.md); needs phase A ([03_feed.md](03_feed.md)), independent
of B.** This is the adoption test recorded as D23: does the visual surface clearly let Xander take in
more from his agents than reading terminal text? It replaces "P4 · rich card output" from
[01_pages.md](01_pages.md): the rich content is the agent's reply itself, not extra card fields.
Read first: [../reference/pages.md](../reference/pages.md) (the page origin, pins, the sandboxed
frame) and the Markdown section of [../reference/daemon-and-ui.md](../reference/daemon-and-ui.md).

## Goal

A coding agent's turn-end reply, exactly as it writes it today, is easier to take in from Foreman
than from the terminal: tables are tables, a diagram is a diagram, a screenshot is visible, a file
path is a link. When a result is better seen than read, the agent writes an HTML file and it opens
inside the thread. No new tool call is required for any of it.

## Steps

| Step | Work | Exit evidence |
|---|---|---|
| **C1 · Renderer** — **done** | Hand-written GFM subset plus a small tokenizer for code colouring (no dependency, no HTML path); see the Markdown entry in [daemon-and-ui.md](../reference/daemon-and-ui.md). Fenced `mermaid` stays a code block until C2. | `test/markdown.test.ts` (table, nested task list, diff, hostile input); checked in headless Chrome. |
| **C2 · Diagrams** | Fenced `mermaid` blocks render as diagrams. Mermaid produces SVG from untrusted text, so render it inside the sandboxed page-origin frame (or with its strict security level and sanitised output), never as live markup on the daemon origin. A block that fails to parse shows as code. | A flowchart and a sequence diagram from a real reply render; a malformed one degrades to code. |
| **C3 · Local files** | Paths in a reply become useful. An image path or Markdown image under the session's cwd shows inline, served by an authenticated daemon route that is realpath-bounded to that session's project root and refuses dotfiles and symlinks out of it (the page listener's checks are the model). Any other file path or `file://` link under the project opens in the editor (`open -a` the configured editor, fixed argv). Paths outside the project render as plain text. | A reply naming a screenshot shows it; `../../.ssh/id_rsa` and a symlink out of the root are refused in a test. |
| **C4 · HTML inline** | When a turn wrote or names an `.html` file under the session's cwd, the reply shows an "Open view" chip. Clicking it mounts the file through the existing pin + page-origin frame (the human's click is the consent, so no `foreman_page` call is needed) in the right column, read-only, reloading on change. `foreman_page` remains for pages that save data or send tells. Add one paragraph to the skill and the light contract: when a result is easier seen than read (a comparison, a plan, a review, a diagram-heavy explanation), write a self-contained HTML file and name its path. | An agent with no Foreman tools writes `report.html`; one click shows it beside the thread. |
| **C5 · Reading comfort** | Long replies: a sticky outline from the reply's headings, the recap (last section) reachable in one key, width capped for reading, code blocks horizontally scrollable. Earlier turns stay collapsed. | Xander's judgement, below. |

## Security notes for builders

- Agent text is untrusted. Nothing from a reply becomes HTML on the daemon origin (`127.0.0.1`),
  which can type into terminals. Anything that must be live markup goes to the page origin
  (`localhost:<page_port>`), which cannot reach the daemon.
- The file route is a new read surface: it serves only under the session's project root, only to the
  authenticated UI, and never lists directories.
- Opening a path in the editor runs a local program: fixed argv, the path passed as one argument
  after realpath checks, never through a shell.

## Exit evidence (the adoption test)

Xander reads the turn-end replies of three real coding sessions in Foreman instead of c11 for a
day and says whether he took in more. If not, record what was missing in this file before building
anything further on the surface.

## Not here

A component catalogue or card schema for rich fields (D20 stands), editing files from the thread,
rendering tool output, a transcript search.
