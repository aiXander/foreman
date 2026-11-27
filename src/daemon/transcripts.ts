// Read-only view of Claude Code's own transcripts (~/.claude/projects/<slug>/<sessionId>.jsonl),
// the feed's source (docs/TODO/03_feed.md). Private format: every field is optional and anything
// that doesn't parse is skipped. Files are tailed by byte offset with a cap per line (a tool result
// can be megabytes); a compact thread lives in memory only. Nothing read here is ever written to
// Foreman's journals, SQLite or logs: transcripts hold whatever the session saw, secrets included.
import { closeSync, fstatSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Digest, ThreadResponse, ThreadTurn } from "../shared/api";
import { heuristicDigest } from "./digest";

const MAX_LINE = 512 * 1024;
const CHUNK = 64 * 1024;
/** Turns kept in memory per tailed session; older ones are re-read from the file on request. */
const KEEP_TURNS = 30;
const MAX_TEXT = 64 * 1024;
const MAX_PATHS = 20;
const FIND_RETRY_MS = 10_000;
/** The transcript is written asynchronously: this soon after a write, a turn may still be ending. */
const SETTLE_MS = 1500;
const SID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
/** Prompts Claude writes itself (slash-command echoes, reminders, notifications, interrupts). */
const SYSTEM_PROMPT = /^\s*(<local-command|<command-name>|<command-message>|<system-reminder>|<task-notification>|\[Request interrupted)/;

function claudeProjectsDir(): string {
  return process.env.FOREMAN_CLAUDE_PROJECTS_DIR || join(homedir(), ".claude", "projects");
}

/** What a session view needs from its thread (no I/O: read from the in-memory tail). */
export interface ThreadFacts {
  title: string | null;
  preview: string | null;
  last_turn_at: string | null;
  open_question: string | null;
  /** The latest reply is newer than the read mark. */
  unread: boolean;
  /** Written to within SETTLE_MS: a turn may still be ending. */
  settling: boolean;
  /** The human's latest prompt on one line (≤ 160 chars). */
  task: string | null;
  /** The latest reply (the final one once the turn ended), for a model digest. In memory only. */
  reply: { uuid: string; text: string } | null;
  /** The heuristic digest of `reply`. */
  digest: Digest | null;
  /** The latest turn: when it started, its tool calls, and its latest tool step (name + file path only). */
  turn: { started_at: string | null; tools: number; step: ToolStep | null } | null;
}

/** A tool step as the board shows it: never the tool's input body or result. */
export interface ToolStep {
  name: string;
  path: string | null;
}

type Question = NonNullable<ThreadTurn["open_question"]>;
interface Turn extends Omit<ThreadTurn, "open_question"> {
  asks: Map<string, Question>;
  uuids: string[];
  /** Timestamp of the turn's newest entry. */
  last: string | null;
  step: ToolStep | null;
}

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const clip = (s: string, n = MAX_TEXT) => (s.length > n ? `${s.slice(0, n)}…` : s);

function promptText(content: unknown): string | null {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return null;
  const parts = content.flatMap((b) => (b?.type === "text" && typeof b.text === "string" ? [b.text] : []));
  return parts.length ? parts.join("\n") : null;
}

/** Folds transcript entries into turns, keeping the newest `keep`; stops at the turn `stopAt` (paging). */
class Thread {
  title: string | null = null;
  turns: Turn[] = [];
  dropped = 0;
  stopped = false;
  lastEntry: string | null = null;
  lastReply: { uuid: string; text: string; ord: number } | null = null;
  version = 0;
  private order = new Map<string, number>();
  private n = 0;

  constructor(
    private keep: number,
    private stopAt: string | null = null,
  ) {}

  add(d: any): void {
    if (this.stopped || !d || typeof d !== "object") return;
    if (d.type === "ai-title") return this.setTitle(str(d.aiTitle)?.trim() ?? null);
    if ((d.type !== "user" && d.type !== "assistant") || d.isSidechain === true) return;
    const uuid = str(d.uuid);
    if (!uuid || this.order.has(uuid)) return;
    const at = str(d.timestamp);
    if (d.type === "user") this.addUser(d, uuid, at);
    else if (Array.isArray(d.message?.content)) this.addAssistant(d.message.content, uuid, at);
  }

  private setTitle(t: string | null): void {
    if (!t || t === this.title) return;
    this.title = clip(t, 200);
    this.version++;
  }

  /** A tool result (only marks a question answered) or a human prompt (starts a turn). */
  private addUser(d: any, uuid: string, at: string | null): void {
    const content = d.message?.content;
    const results = Array.isArray(content) ? content.filter((b) => b?.type === "tool_result") : [];
    if (d.toolUseResult !== undefined || results.length) {
      for (const b of results) for (const t of this.turns) t.asks.delete(String(b.tool_use_id));
      return this.touch(this.current(uuid, at), uuid, at);
    }
    if (d.isMeta || d.isCompactSummary) return;
    const text = promptText(content);
    if (text === null || SYSTEM_PROMPT.test(text)) return;
    this.touch(this.newTurn(uuid, at, clip(text)), uuid, at);
  }

  private addAssistant(content: any[], uuid: string, at: string | null): void {
    const turn = this.current(uuid, at);
    if (!turn) return;
    this.touch(turn, uuid, at);
    for (const b of content) {
      if (b?.type === "text" && typeof b.text === "string" && b.text.trim()) {
        const text = clip(b.text);
        turn.replies.push({ uuid, at, text });
        this.lastReply = { uuid, text, ord: this.order.get(uuid)! };
      } else if (b?.type === "tool_use") {
        addToolUse(turn, b);
      }
    }
  }

  /** Has the human read up to (or past) the latest reply? */
  isRead(mark: string | null): boolean {
    if (!this.lastReply) return true;
    const ord = mark ? this.order.get(mark) : undefined;
    return ord !== undefined && ord >= this.lastReply.ord;
  }

  get openQuestion(): Question | null {
    return this.turns.length ? openQuestion(this.turns[this.turns.length - 1]!) : null;
  }

  private current(uuid: string, at: string | null): Turn | null {
    return this.turns[this.turns.length - 1] ?? this.newTurn(uuid, at, null); // a leading turn with no prompt
  }

  private newTurn(id: string, at: string | null, prompt: string | null): Turn | null {
    if (id === this.stopAt) {
      this.stopped = true;
      return null;
    }
    const turn: Turn = { id, at, prompt, replies: [], tools: { count: 0, names: [], paths: [] }, asks: new Map(), uuids: [], last: at, step: null };
    this.turns.push(turn);
    if (this.turns.length > this.keep) {
      const old = this.turns.shift()!;
      for (const u of old.uuids) this.order.delete(u);
      this.dropped++;
    }
    return turn;
  }

  private touch(turn: Turn | null, uuid: string, at: string | null): void {
    if (!turn) return;
    this.order.set(uuid, this.n++);
    turn.uuids.push(uuid);
    if (at) {
      turn.at ??= at;
      turn.last = at;
    }
    this.lastEntry = uuid;
    this.version++;
  }
}

/** Tool use is summarised (names, file paths); an AskUserQuestion is kept until its result arrives. */
function addToolUse(turn: Turn, b: any): void {
  const name = str(b.name) ?? "tool";
  const { tools } = turn;
  tools.count++;
  if (!tools.names.includes(name)) tools.names.push(name);
  const input = b.input ?? {};
  const path = str(input.file_path) ?? str(input.notebook_path) ?? str(input.path);
  turn.step = { name, path: str(input.file_path) ?? str(input.notebook_path) };
  if (path && tools.paths.length < MAX_PATHS && !tools.paths.includes(path)) tools.paths.push(path);
  const q = name === "AskUserQuestion" && Array.isArray(input.questions) ? input.questions[0] : null;
  if (!q || !str(b.id)) return;
  const options = Array.isArray(q.options) ? q.options.flatMap((o: any) => (str(o?.label) ? [clip(o.label, 200)] : [])) : [];
  turn.asks.set(b.id, { question: clip(str(q.question) ?? "A question", 1000), options });
}

function openQuestion(t: Turn): Question | null {
  let q: Question | null = null;
  for (const v of t.asks.values()) q = v;
  return q;
}

const publicTurn = (t: Turn): ThreadTurn => ({ id: t.id, at: t.at, prompt: t.prompt, replies: t.replies, tools: t.tools, open_question: openQuestion(t) });

function squeeze(s: string, n: number): string {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
}

/** One line of plain text for the list row: Markdown markers dropped, whitespace collapsed. */
function plainPreview(md: string): string {
  return md
    .replace(/```[^\n]*\n?/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/(\*\*|__|`)/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

/**
 * Complete lines from `from` to the end of the file, each handed to `onLine` unless it is over
 * MAX_LINE (skipped without being held). Returns the offset after the last complete line; a
 * trailing partial line is left for the next read. `onLine` returning false stops early.
 */
function readLines(file: string, from: number, onLine: (line: string) => boolean | void): number {
  const fd = openSync(file, "r");
  try {
    const size = fstatSync(fd).size;
    const buf = Buffer.allocUnsafe(CHUNK);
    let pos = from;
    let lineStart = from;
    let parts: Buffer[] = [];
    let partLen = 0;
    let oversize = false;
    while (pos < size) {
      const n = readSync(fd, buf, 0, Math.min(CHUNK, size - pos), pos);
      if (n <= 0) break;
      const view = buf.subarray(0, n);
      let s = 0;
      while (s < n) {
        const nl = view.indexOf(10, s);
        const e = nl === -1 ? n : nl;
        if (!oversize) {
          if (partLen + (e - s) > MAX_LINE) {
            oversize = true;
            parts = [];
            partLen = 0;
          } else if (e > s) {
            parts.push(Buffer.from(view.subarray(s, e)));
            partLen += e - s;
          }
        }
        if (nl === -1) break;
        lineStart = pos + nl + 1;
        const line = !oversize && partLen ? Buffer.concat(parts, partLen).toString("utf8") : null;
        parts = [];
        partLen = 0;
        oversize = false;
        s = nl + 1;
        if (line !== null && onLine(line) === false) return lineStart;
      }
      pos += n;
    }
    return lineStart;
  } finally {
    closeSync(fd);
  }
}

function feed(thread: Thread, line: string): boolean {
  try {
    thread.add(JSON.parse(line));
  } catch {
    // a malformed or foreign line: skip it
  }
  return !thread.stopped;
}

interface Tail {
  digest?: Digest;
  file: string | null;
  lastFind: number;
  offset: number;
  mtime: number;
  thread: Thread;
}

export class Transcripts {
  private tails = new Map<string, Tail>();

  constructor(private dir = claudeProjectsDir()) {}

  /** Tail exactly these sessions (Claude session ids), dropping the rest. Returns the ids whose thread changed. */
  sync(ids: Iterable<string>, now = Date.now()): string[] {
    const want = new Set([...ids].filter((id) => SID_RE.test(id)));
    for (const id of this.tails.keys()) if (!want.has(id)) this.tails.delete(id);
    const changed: string[] = [];
    for (const id of want) if (this.refresh(id, now)) changed.push(id);
    return changed;
  }

  facts(id: string, mark: string | null, now = Date.now()): ThreadFacts | null {
    const t = this.tails.get(id);
    if (!t?.file) return null;
    const th = t.thread;
    const last = th.turns[th.turns.length - 1];
    const reply = th.lastReply;
    if (reply && t.digest?.for_entry !== reply.uuid) t.digest = heuristicDigest(reply.text, reply.uuid);
    const prompt = th.turns.findLast((x) => x.prompt !== null)?.prompt ?? null;
    return {
      title: th.title,
      preview: th.lastReply ? plainPreview(th.lastReply.text) : null,
      last_turn_at: last?.last ?? null,
      open_question: th.openQuestion?.question ?? null,
      unread: !th.isRead(mark),
      settling: now - t.mtime < SETTLE_MS,
      task: prompt === null ? null : squeeze(prompt, 160),
      reply: reply ? { uuid: reply.uuid, text: reply.text } : null,
      digest: reply ? t.digest! : null,
      turn: last ? { started_at: last.at, tools: last.tools.count, step: last.step } : null,
    };
  }

  /** The thread route's body, newest `limit` turns before the turn `before` (null = the latest). */
  thread(id: string, before: string | null, limit: number, mark: string | null): Omit<ThreadResponse, "session"> {
    const t = SID_RE.test(id) ? this.load(id) : null;
    if (!t?.file) return { title: null, turns: [], more_before: null, last_entry: null, read_upto: mark, available: false };
    let th = t.thread;
    if (before !== null) {
      // Older turns: stream the file again, keeping only a window of `limit` turns before `before`.
      th = new Thread(limit, before);
      try {
        readLines(t.file, 0, (line) => feed(th, line));
      } catch {
        return { title: t.thread.title, turns: [], more_before: null, last_entry: t.thread.lastEntry, read_upto: mark, available: false };
      }
      if (!th.stopped) th.turns = []; // `before` is not a turn of this thread
    }
    const turns = th.turns.slice(-limit);
    const more = turns.length && (th.turns.length > turns.length || th.dropped > 0) ? turns[0]!.id : null;
    return { title: t.thread.title, turns: turns.map(publicTurn), more_before: more, last_entry: t.thread.lastEntry, read_upto: mark, available: true };
  }

  private load(id: string): Tail | null {
    if (!this.tails.has(id)) this.refresh(id, Date.now());
    return this.tails.get(id) ?? null;
  }

  private refresh(id: string, now: number): boolean {
    let t = this.tails.get(id);
    if (!t) this.tails.set(id, (t = { file: null, lastFind: 0, offset: 0, mtime: 0, thread: new Thread(KEEP_TURNS) }));
    if (!t.file) {
      if (now - t.lastFind < FIND_RETRY_MS && t.lastFind) return false;
      t.lastFind = now;
      t.file = this.find(id);
      if (!t.file) return false;
    }
    const st = statSync(t.file, { throwIfNoEntry: false });
    if (!st) {
      t.file = null; // moved or deleted: look for it again later
      return true;
    }
    if (st.size === t.offset) return false;
    if (st.size < t.offset) {
      t.offset = 0; // rewritten: refold from the start
      t.thread = new Thread(KEEP_TURNS);
    }
    const before = t.thread.version;
    try {
      t.offset = readLines(t.file, t.offset, (line) => feed(t.thread, line));
    } catch {
      return false; // unreadable right now; the next tick retries
    }
    t.mtime = st.mtimeMs;
    return t.thread.version !== before;
  }

  /** `<dir>/*\/<id>.jsonl`, by session id: never rebuilt from the cwd. */
  private find(id: string): string | null {
    let slugs: string[];
    try {
      slugs = readdirSync(this.dir);
    } catch {
      return null;
    }
    for (const slug of slugs) {
      const f = join(this.dir, slug, `${id}.jsonl`);
      if (statSync(f, { throwIfNoEntry: false })?.isFile()) return f;
    }
    return null;
  }
}
