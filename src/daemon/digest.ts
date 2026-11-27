// A finished turn boiled down (docs/TODO/06_board.md, "The model"): rules over the final reply's
// Markdown, so the human can triage a session without reading it. Pure and deterministic: no I/O.
// Xander's agents open their recap with the key point and name open decisions, what needs shipping
// and security exposures, so a small table of patterns gets far. Every string out is plain text,
// clipped to the contract's caps (`Digest` in src/shared/api.ts); `clipDigest` enforces the same caps
// on a model's answer.
import type { Digest } from "../shared/api";

const CAPS = { headline: 200, asks: [4, 160], ship: [3, 200], notes: [3, 160] } as const;

// ---- the pattern table -------------------------------------------------------------------------

/** Section headings whose items are things the agent wants from the human. */
const ASK_HEADING = /\b(decisions? (for you|needed|to make|pending|left)|open (decisions?|items?|questions?|points?)|decisions? (are )?yours|questions? for you|needs? (you|your)|your (call|go-ahead|input|answer|decision)|blocked on you|still open|waiting on you|for you to (decide|answer|pick))\b/i;
/** Headings whose items are asks only when phrased as a request ("Next" lists mix the agent's plans with the human's). */
const NEXT_HEADING = /^(next( steps?)?|what'?s next|to do|todo)\b/i;
const REQUEST = /\b(you|your)\b|^(please |run |approve |decide |confirm |review |check |merge |push |deploy |pick |choose |tell |say |reply |answer |sign |rotate |open )/i;
/** Headings whose items are commands/steps the human runs. */
const SHIP_HEADING = /\b(to ship|needs? shipping|shipping|ready to (push|ship|deploy)|deploy(ment)?s?|run (this|these|it) yourself|your hands|only you can|for you to run|manual steps?)\b/i;
/** A sentence outside a ship section that hands the human a command (its inline code becomes ship items). */
const SHIP_SENTENCE = /\b(to ship|needs? shipping|shipping (it|this|the change)|run (this|these|it) yourself|on your go-ahead|ready to push|you('ll)? need to run|please run)\b/i;
/** Headings whose items are notes (no action). */
const NOTE_HEADING = /\b(security|caution|warnings?|risks?|worth knowing|heads[- ]up|caveats?|residual exposures?)\b/i;
/** An inline lead label: `**Security:** …`, `Needs you: …`, `Caution: …`. */
const LABEL = /^(security|caution|warning|heads[- ]up|risk|needs you|blocked|to ship)\s*:\s*(.+)$/i;
/** Warnings worth a note wherever they appear. */
const WARNING = /\b(not verified|unverified|could(n't| not) (verify|test|check)|tests? (are |is )?(still )?(fail(ing|s|ed)?)|[1-9]\d* (tests? )?fail(ed|ing)\b|build (is )?(broken|fails|failed))/i;
/** "Needs you: nothing" and friends cancel an ask. */
const NOTHING = /^(nothing|none|no\b|n\/a)/i;

/** Outcome, read from the lead (the key point comes first): first match wins. */
const OUTCOME_RULES: [Digest["outcome"], RegExp][] = [
  ["failed", /\b(I (could not|couldn't|can't|cannot|was unable to|wasn't able to|failed to)|(tests?|build|suite|deploy(ment)?|it) (still )?(fail(s|ed|ing)?|broke|is broken)|blocked (on|by)|did not work|didn't work|not fixed|stuck)\b/i],
  ["partial", /\b(partly|partially|half (done|built)|not yet|still (to do|open|left|missing)|left (open|undone|for later)|remaining|skipped|didn't get to|did not get to|one (thing|item) (is )?left|stopped before)\b/i],
  ["done", /\b(done|finished|fixed|built|added|updated|removed|moved|merged|shipped|deployed|verified|pushed|written|created|renamed|recorded|complete[ds]?|passe?s|green|is (now )?in|are (now )?in|now (has|shows|works|matches|reads|runs)|I('ve| have) (\w+ed|made|run|written|found|put|set|done|sent|opened)|I (\w+ed|made|ran|wrote|found|put|set|did|sent|opened|took))\b/i],
];

// ---- parsing -----------------------------------------------------------------------------------

interface Line {
  text: string;
  code: boolean;
  quote: boolean;
  item: boolean;
  depth: number;
}
interface Section {
  heading: string | null;
  lines: Line[];
}

const FENCE = /^\s{0,3}(```|~~~)/;
const ATX = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/;
const BOLD_LINE = /^\s{0,3}(\*\*|__)(.+?)\1\s*:?\s*$/;
const ITEM = /^(\s*)([-*+]|\d{1,3}[.)])\s+(\[[ xX]\]\s+)?/;

/** Inline Markdown to plain text on one line. Linear regexes only: replies can be 64 KB. */
function plain(md: string): string {
  return md
    .replace(/!?\[([^\]\n]{0,500})\]\([^)\n]{0,2000}\)/g, "$1")
    .replace(/`([^`\n]{0,2000})`/g, "$1")
    .replace(/(\*\*|__|~~)/g, "")
    .replace(/(^|\s)\*(\S)/g, "$1$2")
    .replace(/(\S)\*(\s|$)/g, "$1$2")
    .replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** The leading sentence: up to the first . ! ? followed by a space and a capital (or the end). */
function firstSentence(s: string): string {
  const head = s.slice(0, 1000);
  const m = /^(.+?[.!?])(?=\s+["'(\[A-Z0-9]|$)/.exec(head);
  return (m ? m[1]! : head).trim();
}

/** An entry's gist: its first sentence, plus the next one when the first is only a short label ("Scope."). */
function lead(s: string): string {
  const one = firstSentence(s);
  return one.length >= 30 || one.length === s.length ? one : `${one} ${firstSentence(s.slice(one.length).trim())}`;
}

function headingOf(raw: string): string | null {
  const atx = ATX.exec(raw);
  if (atx) return plain(atx[1]!);
  const b = BOLD_LINE.exec(raw);
  // A bold-only line is a heading when short; a long bold line is a bold lead sentence.
  if (b && b[2]!.length <= 80 && !/[.!?]\s/.test(b[2]!)) return plain(b[2]!).replace(/:$/, "");
  return null;
}

function parse(md: string): Section[] {
  const sections: Section[] = [{ heading: null, lines: [] }];
  let fence: string | null = null;
  for (const raw of md.split("\n")) {
    const f = FENCE.exec(raw);
    if (f) {
      fence = fence === null ? f[1]! : fence === f[1] ? null : fence;
      continue;
    }
    const cur = sections[sections.length - 1]!;
    if (fence !== null) {
      if (raw.trim()) cur.lines.push({ text: raw.trim(), code: true, quote: false, item: false, depth: 0 });
      continue;
    }
    if (!raw.trim()) continue;
    const h = headingOf(raw);
    if (h !== null) {
      sections.push({ heading: h, lines: [] });
      continue;
    }
    const quote = /^\s{0,3}>/.test(raw);
    const body = raw.replace(/^\s{0,3}(>\s?)+/, "");
    const it = ITEM.exec(body);
    cur.lines.push({ text: it ? body.slice(it[0].length) : body.trim(), code: false, quote, item: !!it, depth: it ? it[1]!.length : 0 });
  }
  return sections;
}

/** The lines holding a section's entries: its top-level list items, else its paragraphs (code, quotes and lead labels left out). */
function entryLines(lines: Line[]): Line[] {
  const top = lines.filter((l) => !l.code && !l.quote && l.item);
  const minDepth = Math.min(...top.map((l) => l.depth));
  const items = top.filter((l) => l.depth === minDepth);
  return (items.length ? items : lines.filter((l) => !l.code && !l.quote)).filter((l) => !LABEL.test(plain(l.text))); // labels are read on their own
}
const entries = (lines: Line[]) => entryLines(lines).map((l) => lead(plain(l.text)));

const codeSpans = (s: string) => [...s.matchAll(/`([^`\n]{1,200})`/g)].map((m) => m[1]!.trim());
const sentences = (s: string) => s.split(/(?<=[.!?])\s+/).filter(Boolean);
/** Inline code that reads as a command the human runs (not a path or an identifier). */
const COMMAND = /^(\.\/|(make|git|bun|bunx|npm|npx|pnpm|yarn|uv|uvx|fly|flyctl|vercel|modal|gh|docker|kubectl|psql|wrangler|supabase|terraform|cargo|python3?|brew|ssh|scp|rsync|curl|sudo|claude|foreman)\s)/;
const commands = (s: string) => codeSpans(s).filter((c) => COMMAND.test(c));

// ---- the digest --------------------------------------------------------------------------------

/** What the rules collect, deduplicated in order. */
class Found {
  asks: string[] = [];
  ship: string[] = [];
  notes: string[] = [];
  /** A "Needs you: …" lead: counts only when nothing more specific was found. */
  needsYou: string | null = null;
  add(list: string[], s: string): void {
    const t = s.trim();
    if (t && !list.includes(t)) list.push(t);
  }
}

/** What a section's heading makes of its body: first matching row wins. */
const SECTION_RULES: [RegExp, (s: Section, h: string, f: Found) => void][] = [
  [SHIP_HEADING, (s, _h, f) => {
    const code = s.lines.filter((l) => l.code);
    for (const l of code) if (!/^!\s/.test(l.text)) f.add(f.ship, l.text); // `! cmd` lines are taken everywhere
    if (code.length) return;
    // An entry naming commands ships those commands; otherwise the step itself, in words.
    for (const l of entryLines(s.lines)) for (const c of commands(l.text).length ? commands(l.text) : [lead(plain(l.text))]) f.add(f.ship, c);
  }],
  [ASK_HEADING, (s, h, f) => {
    if (/does not block|doesn't block|non-blocking/i.test(h)) return;
    if (h.endsWith("?")) f.add(f.asks, h); // the heading is the question; its body explains it
    else for (const e of entries(s.lines)) f.add(f.asks, e);
  }],
  [NEXT_HEADING, (s, _h, f) => {
    for (const e of entries(s.lines)) if (REQUEST.test(e)) f.add(f.asks, e);
  }],
  [NOTE_HEADING, (s, h, f) => {
    const first = entries(s.lines)[0];
    if (first) f.add(f.notes, /security/i.test(h) && !/security/i.test(first) ? `Security: ${first}` : first);
  }],
];

/** Rules that apply to any prose line: lead labels, ship sentences, warnings. */
function fromLine(l: Line, f: Found): void {
  const text = plain(l.text);
  const label = LABEL.exec(text);
  if (!label) {
    if (SHIP_SENTENCE.test(text)) for (const c of commands(l.text)) f.add(f.ship, c);
    const w = l.quote ? null : sentences(text).find((x) => WARNING.test(x));
    if (w) f.add(f.notes, w);
    return;
  }
  const key = label[1]!.toLowerCase();
  const rest = firstSentence(label[2]!);
  if (key === "needs you" || key === "blocked") {
    if (!NOTHING.test(rest)) f.needsYou ??= rest.replace(/^./, (c) => c.toUpperCase());
  } else if (key === "to ship") {
    const code = commands(l.text);
    for (const c of code.length ? code : [rest]) f.add(f.ship, c);
  } else f.add(f.notes, `${key[0]!.toUpperCase()}${key.slice(1)}: ${rest}`);
}

/** Direct questions in the closing part (last quarter of the prose, at least 6 lines); only a line's last sentence ("Is it fast? Yes." answers itself). */
function closingQuestions(prose: Line[], f: Found): void {
  for (const l of prose.slice(-Math.max(6, Math.ceil(prose.length / 4)))) {
    const q = sentences(plain(l.text)).pop() ?? "";
    if (q.endsWith("?") && q.length > 8 && !f.asks.some((a) => a.includes(q))) f.add(f.asks, q);
  }
}

/** The lead decides the outcome (the key point comes first); "question" = it ends by asking and did little else. */
function outcomeOf(sections: Section[], prose: Line[], length: number): Digest["outcome"] {
  const lead = [sections[0]!.lines.length ? null : sections[1]?.heading, prose[0] ? plain(prose[0].text) : null].filter(Boolean).join(" ");
  const ruled = OUTCOME_RULES.find(([, re]) => re.test(lead))?.[0];
  const asking = prose.length > 0 && plain(prose[prose.length - 1]!.text).endsWith("?");
  if (ruled === "failed") return "failed";
  if (asking && length < 1200) return "question";
  return ruled ?? (asking ? "question" : "unknown");
}

export function heuristicDigest(reply: string, forEntry: string): Digest {
  const sections = parse(reply);
  const prose = sections.flatMap((s) => s.lines.filter((l) => !l.code && !l.quote));
  const f = new Found();
  for (const s of sections) {
    for (const l of s.lines) if (/^!\s+\S/.test(l.text)) f.add(f.ship, l.text.replace(/^!\s+/, ""));
    const rule = s.heading ? SECTION_RULES.find(([re]) => re.test(s.heading!)) : null;
    rule?.[1](s, s.heading!, f);
    for (const l of s.lines) if (!l.code) fromLine(l, f);
  }
  closingQuestions(prose, f);
  if (!f.asks.length && f.needsYou) f.add(f.asks, f.needsYou);
  // A reply with no prose (only code or a heading) still gets a headline: clipDigest needs one.
  const src = (prose[0] ? plain(prose[0].text) : sections.find((s) => s.heading)?.heading) || plain(sections.flatMap((s) => s.lines)[0]?.text ?? "") || "Reply without text";
  const d = { headline: firstSentence(src), outcome: outcomeOf(sections, prose, reply.length), asks: f.asks, ship: f.ship, notes: f.notes, source: "heuristic", for_entry: forEntry };
  return clipDigest(d)!;
}

/** Enforce the contract's caps and plain-text shape; null = not a digest. Also the model path's validator. */
export function clipDigest(d: unknown): Digest | null {
  if (!d || typeof d !== "object") return null;
  const o = d as Record<string, unknown>;
  const outcomes: Digest["outcome"][] = ["done", "partial", "failed", "question", "unknown"];
  if (typeof o.headline !== "string" || !o.headline.trim() || typeof o.for_entry !== "string") return null;
  const list = (v: unknown, [n, len]: readonly [number, number]) => (Array.isArray(v) ? v : []).filter((x): x is string => typeof x === "string").map(plain).filter(Boolean).slice(0, n).map((x) => clip(x, len));
  return {
    headline: clip(plain(o.headline), CAPS.headline),
    outcome: outcomes.includes(o.outcome as Digest["outcome"]) ? (o.outcome as Digest["outcome"]) : "unknown",
    asks: list(o.asks, CAPS.asks),
    ship: list(o.ship, CAPS.ship),
    notes: list(o.notes, CAPS.notes),
    source: o.source === "model" ? "model" : "heuristic",
    for_entry: o.for_entry,
  };
}
