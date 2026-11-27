// A hand-written GitHub-flavoured Markdown subset for agent replies and card fields (plan §16):
// paragraphs, headings h1–h6, nested bullet/numbered/task lists, block quotes, GFM tables, rules,
// fenced code (with a language), inline code, bold, italic, strikethrough, links and bare URLs.
// It parses to plain data that React renders as text nodes, so there is no HTML path at all: raw
// HTML stays literal text, and a link is kept only for an absolute http(s) URL (anything else —
// javascript:, data:, file:, relative — renders as its label followed by the raw target, as text).
// Hand-written rather than a library: it is small, has no dependency, and its leniencies (a link
// target with spaces, newlines kept as breaks) suit agent text.

export type Inline =
  | { t: "text"; v: string }
  | { t: "code"; v: string }
  | { t: "strong"; c: Inline[] }
  | { t: "em"; c: Inline[] }
  | { t: "del"; c: Inline[] }
  | { t: "link"; href: string; c: Inline[] };

/** A list item: its first paragraph, a task checkbox state when it is `[ ]`/`[x]`, nested blocks. */
export type ListItem = { c: Inline[]; checked?: boolean; sub?: Block[] };
export type Align = "left" | "center" | "right" | null;

export type Block =
  | { t: "p"; c: Inline[] }
  | { t: "h"; level: number; c: Inline[] }
  | { t: "ul"; items: ListItem[] }
  | { t: "ol"; start: number; items: ListItem[] }
  | { t: "quote"; c: Block[] }
  | { t: "table"; align: Align[]; head: Inline[][]; rows: Inline[][][] }
  | { t: "hr" }
  | { t: "pre"; v: string; lang?: string };

/** The only link targets that become clickable. */
export function safeHref(raw: string): string | null {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

const MARKER = /^(\s*)([-*+]|\d{1,9}[.)])(\s+)(.*)$/;
const BULLET = /^\s*[-*+]\s+/;
const NUMBER = /^\s*\d{1,9}[.)]\s+/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const FENCE = /^\s{0,3}(`{3,}|~{3,})\s*([\w+#.-]*)/;
const QUOTE = /^\s{0,3}>\s?/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const TABLE_DELIM = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const TASK = /^\[([ xX])\]\s+/;
/** A line ending in two spaces or a backslash is a hard break. */
const HARD_BREAK = /( {2,}|\\)$/;
/** Quotes and lists nest by recursion; past this depth the rest stays text (hostile `>>>>…`). */
const MAX_DEPTH = 8;

type Lines = { lines: string[]; i: number; depth: number };

const indentOf = (s: string) => s.match(/^ */)![0].length;
/** A header row with a pipe, then a delimiter row with the same number of cells. */
const isTableStart = (lines: string[], i: number) =>
  lines[i]!.includes("|") && TABLE_DELIM.test(lines[i + 1] ?? "") && splitRow(lines[i]!).length === splitRow(lines[i + 1]!).length;
/** Lines that start a block other than a paragraph (they end a paragraph). */
const startsBlock = (lines: string[], i: number) => {
  const l = lines[i]!;
  return FENCE.test(l) || HEADING.test(l) || RULE.test(l) || QUOTE.test(l) || MARKER.test(l) || isTableStart(lines, i);
};

/** Each block reader consumes lines from `r.i` and returns a block, or null when it doesn't apply. */
function fenced(r: Lines): Block | null {
  const fence = r.lines[r.i]!.match(FENCE);
  if (!fence) return null;
  const body: string[] = [];
  for (r.i++; r.i < r.lines.length && !r.lines[r.i]!.trimStart().startsWith(fence[1]!); r.i++) body.push(r.lines[r.i]!);
  r.i++;
  const lang = fence[2]!.toLowerCase();
  return lang ? { t: "pre", v: body.join("\n"), lang } : { t: "pre", v: body.join("\n") };
}

function heading(r: Lines): Block | null {
  const h = r.lines[r.i]!.match(HEADING);
  if (!h) return null;
  r.i++;
  return { t: "h", level: h[1]!.length, c: parseInline(h[2]!) };
}

function rule(r: Lines): Block | null {
  if (!RULE.test(r.lines[r.i]!)) return null;
  r.i++;
  return { t: "hr" };
}

function quote(r: Lines): Block | null {
  if (r.depth >= MAX_DEPTH || !QUOTE.test(r.lines[r.i]!)) return null;
  const body: string[] = [];
  for (; r.i < r.lines.length && QUOTE.test(r.lines[r.i]!); r.i++) body.push(r.lines[r.i]!.replace(QUOTE, ""));
  return { t: "quote", c: blocks(body, r.depth + 1) };
}

/** Table cells: split on pipes outside backticks; `\\|` is a literal pipe; outer pipes are optional. */
function splitRow(line: string): string[] {
  const parts = line.trim().match(/(?:\\.|`[^`]*`?|[^|\\`])+|\|/g) ?? [];
  const cells = [""];
  for (const p of parts) {
    if (p === "|") cells.push("");
    else cells[cells.length - 1] += p.replace(/\\\|/g, "|");
  }
  if (line.trim().startsWith("|")) cells.shift();
  if (cells.length > 1 && /(^|[^\\])\|$/.test(line.trim())) cells.pop();
  return cells.map((c) => c.trim());
}

function table(r: Lines): Block | null {
  if (!isTableStart(r.lines, r.i)) return null;
  const head = splitRow(r.lines[r.i]!);
  const align: Align[] = splitRow(r.lines[r.i + 1]!).map((d) => (d.startsWith(":") && d.endsWith(":") ? "center" : d.endsWith(":") ? "right" : d.startsWith(":") ? "left" : null));
  const width = head.length;
  const fit = <T,>(xs: T[], fill: T) => Array.from({ length: width }, (_, k) => xs[k] ?? fill);
  const rows: Inline[][][] = [];
  for (r.i += 2; r.i < r.lines.length && r.lines[r.i]!.trim() && r.lines[r.i]!.includes("|"); r.i++) {
    rows.push(fit(splitRow(r.lines[r.i]!), "").map(parseInline));
  }
  return { t: "table", align: fit(align, null), head: head.map(parseInline), rows };
}

function list(r: Lines): Block | null {
  const first = r.lines[r.i]!.match(MARKER);
  if (!first || r.depth >= MAX_DEPTH) return null;
  const indent = first[1]!.length;
  const ordered = /\d/.test(first[2]!);
  const sibling = (l: string) => indentOf(l) === indent && (ordered ? NUMBER : BULLET).test(l);
  const items: ListItem[] = [];
  for (let m; r.i < r.lines.length && sibling(r.lines[r.i]!) && (m = r.lines[r.i]!.match(MARKER)); ) {
    r.i++;
    items.push(listItem([m[4]!, ...itemLines(r, indent, indent + m[2]!.length + m[3]!.length, sibling)], r.depth + 1));
  }
  return ordered ? { t: "ol", start: Number(first[2]!.slice(0, -1)), items } : { t: "ul", items };
}

/** An item's lines after its marker line: more-indented lines (dedented to its content), and blanks
 * only when indented content or a sibling item follows them. */
function itemLines(r: Lines, indent: number, offset: number, sibling: (l: string) => boolean): string[] {
  const body: string[] = [];
  for (; r.i < r.lines.length; r.i++) {
    const line = r.lines[r.i]!;
    if (line.trim()) {
      if (indentOf(line) <= indent) break;
      body.push(line.slice(Math.min(indentOf(line), offset)));
      continue;
    }
    const next = r.lines.slice(r.i + 1).find((l) => l.trim());
    if (!next || (indentOf(next) <= indent && !sibling(next))) break;
    body.push("");
  }
  return body;
}

/** The item's leading text lines form its own paragraph (soft breaks as spaces); the rest are nested blocks. */
function listItem(body: string[], depth: number): ListItem {
  let k = 1;
  while (k < body.length && body[k]!.trim() && !startsBlock(body, k)) k++;
  let text = body
    .slice(0, k)
    .map((l, j, all) => `${l.replace(HARD_BREAK, "").trim()}${j < all.length - 1 && HARD_BREAK.test(l) ? "\n" : " "}`)
    .join("")
    .trimEnd();
  const task = text.match(TASK);
  if (task) text = text.slice(task[0].length);
  const item: ListItem = { c: parseInline(text) };
  if (task) item.checked = task[1] !== " ";
  const sub = blocks(body.slice(k), depth);
  if (sub.length) item.sub = sub;
  return item;
}

function paragraph(r: Lines): Block | null {
  const para: string[] = [];
  while (r.i < r.lines.length && r.lines[r.i]!.trim() && (!para.length || !startsBlock(r.lines, r.i))) {
    para.push(r.lines[r.i++]!.replace(HARD_BREAK, ""));
  }
  return { t: "p", c: parseInline(para.join("\n")) };
}

const BLOCKS = [fenced, heading, rule, quote, table, list, paragraph];

function blocks(lines: string[], depth: number): Block[] {
  const r: Lines = { lines, i: 0, depth };
  const out: Block[] = [];
  while (r.i < r.lines.length) {
    if (!r.lines[r.i]!.trim()) {
      r.i++;
      continue;
    }
    for (const read of BLOCKS) {
      const b = read(r);
      if (b) {
        out.push(b);
        break;
      }
    }
  }
  return out;
}

export function parseMarkdown(src: string): Block[] {
  const lines = src
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/^\t+/, (t) => "    ".repeat(t.length)));
  return blocks(lines, 0);
}

/** A span reader at `s[i]`: the node (a string = literal text) and where it ends, or null when it doesn't apply. */
type Span = (s: string, i: number) => { node: Inline | string; end: number } | null;

const escaped: Span = (s, i) => (s[i] === "\\" && /[\\`*_[\]()#+\-.!|~>]/.test(s[i + 1] ?? "") ? { node: s[i + 1]!, end: i + 2 } : null);

const code: Span = (s, i) => {
  if (s[i] !== "`") return null;
  const end = s.indexOf("`", i + 1);
  return end > i + 1 ? { node: { t: "code", v: s.slice(i + 1, end) }, end: end + 1 } : null;
};

/** A doubled delimiter (`**`, `__`, `~~`) around non-empty content. */
const pair =
  (chars: string, t: "strong" | "del"): Span =>
  (s, i) => {
    const ch = s[i]!;
    if (!chars.includes(ch) || s[i + 1] !== ch) return null;
    const end = s.indexOf(ch + ch, i + 2);
    return end > i + 2 ? { node: { t, c: parseInline(s.slice(i + 2, end)) }, end: end + 2 } : null;
  };

const isWord = (c: string | undefined) => c !== undefined && /\w/.test(c);

/** `*` works anywhere; `_` only at word boundaries, so snake_case identifiers stay intact. */
const emOpens = (s: string, i: number, ch: string) => s[i + 1] !== undefined && s[i + 1] !== ch && s[i + 1] !== " " && (ch === "*" || !isWord(s[i - 1]));
const emCloses = (s: string, end: number, ch: string) => s[end - 1] !== " " && (ch === "*" || !isWord(s[end + 1]));

const em: Span = (s, i) => {
  const ch = s[i]!;
  if ((ch !== "*" && ch !== "_") || !emOpens(s, i, ch)) return null;
  const end = s.indexOf(ch, i + 1);
  return end > i + 1 && emCloses(s, end, ch) ? { node: { t: "em", c: parseInline(s.slice(i + 1, end)) }, end: end + 1 } : null;
};

const link: Span = (s, i) => {
  if (s[i] !== "[") return null;
  const close = s.indexOf("](", i + 1);
  const end = close > i ? s.indexOf(")", close + 2) : -1;
  if (end < 0) return null;
  const label = s.slice(i + 1, close);
  const target = s.slice(close + 2, end).trim();
  const href = safeHref(target);
  return { node: href ? { t: "link", href, c: parseInline(label) } : `${label} (${target})`, end: end + 1 };
};

/** A bare http(s) URL; trailing punctuation stays outside it. */
const bareUrl: Span = (s, i) => {
  if (s[i] !== "h" || isWord(s[i - 1])) return null;
  const m = s.slice(i).match(/^https?:\/\/[^\s<>"'`]*[^\s<>"'`.,;:!?)\]]/);
  const href = m && safeHref(m[0]);
  return href ? { node: { t: "link", href, c: [{ t: "text", v: m[0] }] }, end: i + m[0].length } : null;
};

const SPANS = [escaped, code, pair("*_", "strong"), pair("~", "del"), em, link, bareUrl];

/** Spans nest by recursion (a label inside a label…); past this depth the rest stays text. */
const MAX_INLINE_DEPTH = 16;
let inlineDepth = 0;

/** Inline spans. Unmatched markers stay literal; nothing here can produce markup. */
export function parseInline(s: string): Inline[] {
  if (inlineDepth >= MAX_INLINE_DEPTH) return s ? [{ t: "text", v: s }] : [];
  inlineDepth++;
  try {
    return spans(s);
  } finally {
    inlineDepth--;
  }
}

function spans(s: string): Inline[] {
  const out: Inline[] = [];
  let text = "";
  let i = 0;
  while (i < s.length) {
    const hit = SPANS.reduce<ReturnType<Span>>((found, span) => found ?? span(s, i), null);
    if (!hit) {
      text += s[i++];
      continue;
    }
    if (typeof hit.node === "string") text += hit.node;
    else {
      if (text) out.push({ t: "text", v: text });
      text = "";
      out.push(hit.node);
    }
    i = hit.end;
  }
  if (text) out.push({ t: "text", v: text });
  return out;
}
