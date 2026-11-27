// The centre column: the brief (digest) first, then the session's conversation read from Claude's
// transcript (GET …/thread), oldest first. Earlier turns collapse to the prompt + the reply's first
// line; the latest reply shows a few lines behind "Read the full reply". Opening a thread marks it
// read once it has been visible with the window focused for a second. Replies render only through
// `Reply` (the single Markdown call site for transcript text).
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { SessionView, ThreadResponse, ThreadTurn } from "../../shared/api";
import { ApiError, api, Unauthorized } from "../client";
import { dateTime, relPath } from "../format";
import { Markdown } from "./Markdown";

const PAGE = 20;

/** The newest entry of each open thread, so App's `e` key can mark it read without refetching. */
export const threadMarks = new Map<string, string | null>();
/** Threads the human marked unread (`u`) at this entry: the auto-mark leaves them alone until it changes. */
const keptUnread = new Map<string, string | null>();

export function markRead(id: string, upto: string | null): Promise<unknown> {
  if (upto === null) keptUnread.set(id, threadMarks.get(id) ?? null);
  else keptUnread.delete(id);
  return api.markRead(id, upto);
}

type Load = { status: "loading" } | { status: "error"; message: string } | { status: "ok"; data: ThreadResponse };

export function Thread({ s, rev, brief, replyBox, onUnauthorized }: { s: SessionView; rev: number; brief: ReactNode; replyBox: ReactNode; onUnauthorized: () => void }) {
  const { load, data, older, loadEarlier, scroller } = useThread(s, rev, onUnauthorized);
  const turns = data?.available ? data.turns : [];
  const lastTurn = turns[turns.length - 1] ?? null;
  const status =
    load.status === "loading" ? "Reading the conversation…" : load.status === "error" ? load.message : !data?.available ? "No transcript found for this session." : turns.length === 0 ? "No turns yet." : null;
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[80ch] px-6 pt-5 pb-8">
          {brief}
          {turns.length ? <p className="mb-2 text-[12px] font-medium text-ink-3">Conversation</p> : null}
          {status ? <p className="py-6 text-[14px] text-ink-2">{status}</p> : null}
          {data?.available && data.more_before ? (
            <button type="button" className="btn btn-sm mb-4" disabled={older} onClick={loadEarlier}>
              {older ? "Loading…" : "Load earlier turns"}
            </button>
          ) : null}
          {turns.map((t) => (t === lastTurn ? <OpenTurn key={t.id} t={t} s={s} latest /> : <ClosedTurn key={t.id} t={t} s={s} />))}
        </div>
      </div>
      <div className="flex-none border-t border-line bg-ground-2/70 px-6 py-3">
        <div className="mx-auto w-full max-w-[80ch]">{replyBox}</div>
      </div>
    </div>
  );
}

/** Loads, refreshes and pages the thread, keeps the scroll position sensible, and marks it read. */
function useThread(s: SessionView, rev: number, onUnauthorized: () => void) {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [older, setOlder] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  /** Keep the view still while older turns are prepended (the brief is at the top, so a thread opens scrolled to it). */
  const pendingScroll = useRef<{ height: number; top: number } | null>(null);

  // A failed refresh keeps what is already shown; only a first load shows the error.
  const fail = useCallback(
    (e: unknown) => {
      if (e instanceof Unauthorized) return onUnauthorized();
      const message = e instanceof ApiError && e.status === 404 ? "No transcript found for this session." : `Couldn't load the conversation: ${e instanceof Error ? e.message : String(e)}`;
      setLoad((prev) => (prev.status === "ok" ? prev : { status: "error", message }));
    },
    [onUnauthorized],
  );

  // The latest page, on open and whenever the daemon says the thread (or the session's last turn) moved.
  useEffect(() => {
    let cancelled = false;
    api
      .thread(s.id, null, PAGE)
      .then((r) => {
        if (cancelled) return;
        setLoad((prev) => ({ status: "ok", data: prev.status === "ok" ? merge(prev.data, r) : r }));
      })
      .catch((e) => !cancelled && fail(e));
    return () => {
      cancelled = true;
    };
  }, [s.id, rev, s.last_turn_at, fail]);

  const data = load.status === "ok" ? load.data : null;
  useEffect(() => {
    if (data) threadMarks.set(s.id, data.last_entry);
  }, [s.id, data]);

  useLayoutEffect(() => {
    const el = scroller.current;
    const p = pendingScroll.current;
    if (!el || !p || !data) return;
    pendingScroll.current = null;
    el.scrollTop = p.top + (el.scrollHeight - p.height);
  });

  useAutoRead(s.id, data, setLoad);
  // `u` keeps a thread unread while it stays open; opening it again later reads it.
  useEffect(() => () => void keptUnread.delete(s.id), [s.id]);

  const loadEarlier = () => {
    if (!data?.more_before || older) return;
    setOlder(true);
    api
      .thread(s.id, data.more_before, PAGE)
      .then((r) => {
        const el = scroller.current;
        if (el) pendingScroll.current = { height: el.scrollHeight, top: el.scrollTop };
        setLoad((prev) => (prev.status === "ok" ? { status: "ok", data: { ...prev.data, turns: [...r.turns.filter((t) => !prev.data.turns.some((x) => x.id === t.id)), ...prev.data.turns], more_before: r.more_before } } : prev));
      })
      .catch(fail)
      .finally(() => setOlder(false));
  };
  return { load, data, older, loadEarlier, scroller };
}

/** A refetched latest page laid over what is loaded: older pages stay, the overlap is replaced. */
function merge(prev: ThreadResponse, next: ThreadResponse): ThreadResponse {
  const first = next.turns[0];
  const at = first ? prev.turns.findIndex((t) => t.id === first.id) : -1;
  if (at <= 0) return next;
  return { ...next, turns: [...prev.turns.slice(0, at), ...next.turns], more_before: prev.more_before };
}

/** Mark read after the thread has been visible with the window focused for 1 s (not after `u`). */
function useAutoRead(id: string, data: ThreadResponse | null, setLoad: (f: (l: Load) => Load) => void) {
  const upto = data?.available ? data.last_entry : null;
  const unread = upto !== null && upto !== data?.read_upto;
  useEffect(() => {
    if (!unread || (keptUnread.has(id) && keptUnread.get(id) === upto)) return;
    keptUnread.delete(id);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fire = () =>
      api
        .markRead(id, upto)
        .then(() => setLoad((l) => (l.status === "ok" ? { status: "ok", data: { ...l.data, read_upto: upto } } : l)))
        .catch(() => {}); // the row stays unread; the next open tries again
    const arm = () => {
      clearTimeout(timer);
      if (document.visibilityState === "visible" && document.hasFocus()) timer = setTimeout(fire, 1000);
    };
    const disarm = () => clearTimeout(timer);
    arm();
    window.addEventListener("focus", arm);
    window.addEventListener("blur", disarm);
    document.addEventListener("visibilitychange", arm);
    return () => {
      disarm();
      window.removeEventListener("focus", arm);
      window.removeEventListener("blur", disarm);
      document.removeEventListener("visibilitychange", arm);
    };
  }, [id, upto, unread, setLoad]);
}

/** Agent text from the transcript: the one place it becomes Markdown. */
function Reply({ text, hero = false }: { text: string; hero?: boolean }) {
  return <Markdown text={text} className={hero ? "text-[15px] leading-[1.65] text-ink" : "text-[13.5px] leading-relaxed text-ink-2"} />;
}

function Prompt({ t, clamp }: { t: ThreadTurn; clamp: boolean }) {
  if (t.prompt === null) return <p className="text-[12px] text-ink-3 italic">Continued from an earlier session</p>;
  return (
    <div className="rounded-lg border border-line-2 bg-panel-2 px-3.5 py-2">
      <p className="mb-0.5 flex items-baseline gap-2 text-[11.5px] text-ink-3">
        <span className="font-medium text-accent">You</span>
        {t.at ? <span title={dateTime(t.at) ?? undefined}>{hm(t.at)}</span> : null}
      </p>
      <p className={`text-[13.5px] leading-relaxed break-words whitespace-pre-wrap text-ink-2 ${clamp ? "line-clamp-2" : ""}`}>{t.prompt}</p>
    </div>
  );
}

function OpenTurn({ t, s, latest = false }: { t: ThreadTurn; s: SessionView; latest?: boolean }) {
  const final = t.replies[t.replies.length - 1];
  const notes = t.replies.slice(0, -1);
  return (
    <article className={latest ? "mt-6 first:mt-0" : ""} aria-label="Turn">
      <Prompt t={t} clamp={false} />
      <ToolLine t={t} s={s} notes={notes} />
      {final ? <div className="mt-3">{latest ? <Clamped text={final.text} /> : <Reply text={final.text} hero />}</div> : null}
      {t.open_question ? <Question q={t.open_question} /> : null}
    </article>
  );
}

/** The latest reply, a few lines deep: the brief above already says what it amounts to. */
function Clamped({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (el && !open) setOverflows(el.scrollHeight > el.clientHeight + 4);
  }, [text, open]);
  return (
    <div>
      <div ref={box} className={open ? "" : "reply-clamp"} data-overflows={overflows && !open}>
        <Reply text={text} hero />
      </div>
      {overflows || open ? (
        <button type="button" className="btn btn-sm mt-2" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Show less" : "Read the full reply"}
        </button>
      ) : null}
    </div>
  );
}

/** An earlier turn: the prompt and the reply's first line; click to open it in place. */
function ClosedTurn({ t, s }: { t: ThreadTurn; s: SessionView }) {
  const [open, setOpen] = useState(false);
  if (open) {
    return (
      <div className="mb-5 border-b border-line/70 pb-5">
        <button type="button" className="mb-2 text-[11.5px] text-ink-3 hover:text-ink" onClick={() => setOpen(false)}>
          Collapse
        </button>
        <OpenTurn t={t} s={s} />
      </div>
    );
  }
  const final = t.replies[t.replies.length - 1];
  return (
    <button type="button" onClick={() => setOpen(true)} className="mb-1 block w-full rounded-md px-2 py-1.5 text-left hover:bg-panel-2" title="Show this turn">
      <span className="flex items-baseline gap-2 text-[12.5px]">
        <span className="flex-none text-[11px] text-ink-3 tabular-nums">{hm(t.at)}</span>
        <span className="min-w-0 flex-1 truncate text-ink-2">{t.prompt ?? "Continued from an earlier session"}</span>
        {t.tools.count ? <span className="flex-none text-[11px] text-ink-3">{`${t.tools.count} tool${t.tools.count === 1 ? "" : "s"}`}</span> : null}
      </span>
      {final ? <span className="mt-0.5 block truncate pl-[2.6rem] text-[12.5px] text-ink-3">{firstLine(final.text)}</span> : null}
    </button>
  );
}

/** "14:05" for a turn's time; empty when unknown. */
function hm(ts: string | null): string {
  const d = ts ? new Date(ts) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) : "";
}

/** The reply's first non-empty line without Markdown markers, as plain text. */
function firstLine(md: string): string {
  const line = md.split("\n").find((l) => l.trim() && !l.trim().startsWith("```")) ?? "";
  return line.replace(/^\s*(#+|[-*+]|\d+\.|>)\s+/, "").replace(/\*\*|`/g, "").trim();
}

/** "14 tool calls · Edit, Bash · 3 files"; opens to the files and the turn's interim messages. */
function ToolLine({ t, s, notes }: { t: ThreadTurn; s: SessionView; notes: ThreadTurn["replies"] }) {
  if (!t.tools.count && !notes.length) return null;
  const parts = [];
  if (t.tools.count) parts.push(`${t.tools.count} tool call${t.tools.count === 1 ? "" : "s"}`);
  if (t.tools.names.length) parts.push(t.tools.names.slice(0, 4).join(", ") + (t.tools.names.length > 4 ? ` +${t.tools.names.length - 4}` : ""));
  if (t.tools.paths.length) parts.push(`${t.tools.paths.length} file${t.tools.paths.length === 1 ? "" : "s"}`);
  if (notes.length) parts.push(`${notes.length} earlier message${notes.length === 1 ? "" : "s"}`);
  return (
    <details className="mt-2.5 text-[12px] text-ink-3">
      <summary className="cursor-pointer">{parts.join(" · ")}</summary>
      <div className="mt-2 space-y-3 border-l border-line-2 pl-3.5">
        {t.tools.paths.length ? (
          <ul className="font-mono text-[11.5px]">
            {t.tools.paths.map((p) => (
              <li key={p} className="truncate" title={p}>
                {relPath(p, s.project)}
              </li>
            ))}
          </ul>
        ) : null}
        {notes.map((n) => (
          <Reply key={n.uuid} text={n.text} />
        ))}
      </div>
    </details>
  );
}

function Question({ q }: { q: { question: string; options: string[] } }) {
  return (
    <section className="mt-4 rounded-lg bg-warn-bg px-4 py-3" aria-label="Open question">
      <p className="text-[12px] font-medium text-[#ffe2a3]">Claude is asking</p>
      <p className="mt-1 text-[15px] leading-snug text-white">{q.question}</p>
      {q.options.length ? (
        <ul className="mt-2 space-y-1 text-[13.5px] text-ink">
          {q.options.map((o, i) => (
            <li key={i} className="flex gap-2">
              <span className="flex-none text-ink-3 tabular-nums">{`${i + 1}.`}</span>
              <span className="break-words">{o}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="mt-2.5 text-[12px] text-ink-3">Answer it in the terminal for now; answering here comes in a later phase.</p>
    </section>
  );
}
