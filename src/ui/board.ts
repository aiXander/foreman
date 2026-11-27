// The board's model: columns by triage, their order, each project's stable hue, and the optimistic
// "cleared" override that moves a card to Idle the moment the human clears it (the daemon's next
// snapshot confirms it).
import type { SessionView, Triage } from "../shared/api";
import { lastMoved } from "./format";

/** The board's visible columns, most urgent first; Idle sits collapsed in a strip under them. */
export const COLUMNS = ["blocked", "decide", "review", "working"] as const;
export type Column = (typeof COLUMNS)[number];

export const columnName: Record<Triage, string> = { blocked: "Blocked", decide: "Decide", review: "Review", working: "Working", idle: "Idle" };
export const columnEmpty: Record<Column, string> = {
  blocked: "Nothing is stuck.",
  decide: "No open questions.",
  review: "Nothing new to look over.",
  working: "No agent is mid-turn.",
};
/** The summary line's words: "2 blocked · 3 to decide · 4 to review · 5 working". */
export const columnCount: Record<Column, string> = { blocked: "blocked", decide: "to decide", review: "to review", working: "working" };

const rank: Record<Triage, number> = { blocked: 0, decide: 1, review: 2, working: 3, idle: 4 };

/** Clearable columns: a finished turn the human has not looked at. */
export const clearable = (t: Triage) => t === "decide" || t === "review";

/** Sessions cleared on this tab, keyed by id → the `lastMoved` they were cleared at. */
export type Cleared = Record<string, string>;

/** The column a session shows in: its triage, unless the human just cleared this very turn. */
export function triageOf(s: SessionView, cleared: Cleared): Triage {
  return clearable(s.triage) && cleared[s.id] === lastMoved(s) ? "idle" : s.triage;
}

/** Board order: column rank, then the most recently moved first. */
export function boardOrder(list: SessionView[], cleared: Cleared): SessionView[] {
  return [...list].sort((a, b) => rank[triageOf(a, cleared)] - rank[triageOf(b, cleared)] || lastMoved(b).localeCompare(lastMoved(a)) || a.id.localeCompare(b.id));
}

function fnv(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Project hues (oklch), ≥ 40° apart and kept off the column signals (coral, amber, green, violet). */
const PALETTE = [225, 345, 105, 305, 185, 45, 265];
let hues = new Map<string, number>();

/**
 * Give each known project its palette slot: the name's hash picks it, and a project whose slot is
 * taken moves to the next free one (in sorted order), so a handful of projects never share a hue
 * and each keeps its colour while the set of projects stays the same. App calls it as projects change.
 */
export function assignHues(projects: string[]): void {
  const used = new Set<number>();
  hues = new Map();
  for (const p of [...projects].sort()) {
    let i = fnv(p) % PALETTE.length;
    for (let k = 0; k < PALETTE.length && used.has(i); k++) i = (i + 1) % PALETTE.length;
    used.add(i);
    hues.set(p, PALETTE[i]!);
  }
}

/** A project's stable hue, shown as the card's edge, its tag and filter dot. */
function projectHue(project: string): number {
  return hues.get(project) ?? PALETTE[fnv(project) % PALETTE.length]!;
}

/** Inline style that sets the project hue for `.proj-*` classes. */
export const hueStyle = (project: string) => ({ "--proj-h": projectHue(project) }) as React.CSSProperties;
