// The human's read marks on transcript threads (feed plan, item 2): a `thread.read` UI event in
// `~/.foreman/ui/events.jsonl`, keyed by Claude's own session id (a thread is one transcript file,
// whatever Foreman calls the session), carrying the newest entry uuid the human saw; null = unread.
// Only that uuid is stored, never transcript content. It survives a projection rebuild.
import { statSync } from "node:fs";
import { Journal } from "../shared/journal";
import { ensureDir, paths } from "../shared/paths";
import { LOCK_TIMEOUT } from "../shared/store";

const MARK_RE = /^[A-Za-z0-9_-]{1,128}$/;

export const isReadMark = (x: unknown): x is string | null => x === null || (typeof x === "string" && MARK_RE.test(x));

export class ReadMarks {
  private journal = new Journal(paths.uiJournal(), paths.uiLock());
  private cache: { size: number; mtime: number; marks: Map<string, string | null> } | null = null;

  /** Folded marks, re-read only when the file changed. */
  all(): Map<string, string | null> {
    const st = statSync(paths.uiJournal(), { throwIfNoEntry: false });
    const size = st?.size ?? 0;
    const mtime = st?.mtimeMs ?? 0;
    if (this.cache?.size === size && this.cache.mtime === mtime) return this.cache.marks;
    const marks = new Map<string, string | null>();
    if (st) {
      for (const e of this.journal.readAll()) {
        const upto = (e.payload as { upto?: unknown } | null)?.upto;
        if (e.type === "thread.read" && typeof e.native_id === "string" && isReadMark(upto)) marks.set(e.native_id, upto);
      }
    }
    this.cache = { size, mtime, marks };
    return marks;
  }

  set(nativeId: string, upto: string | null): void {
    ensureDir(paths.ui());
    this.journal.append([{ type: "thread.read", payload: { upto }, fields: { native_id: nativeId, source: "daemon" } }], { lockTimeoutMs: LOCK_TIMEOUT.mutation, durable: true });
  }
}
