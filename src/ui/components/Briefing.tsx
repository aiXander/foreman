// The briefing above the board (docs/TODO/07_foreman_agent.md, F1): the briefer's note — a headline,
// then what needs the human in priority order (the ask restated, "I'd answer: …" to copy), then quiet
// lines for done / stuck / safe to ignore, and an ask box about the team. Read-only: nothing here
// sends anything to a session. Every briefing string is plain text; only answers render as Markdown.
// Keys (never while typing): `b` opens/closes it, `/` jumps to the ask box.
import { useEffect, useRef, useState } from "react";
import type { BriefingItem, BriefingState, SessionView } from "../../shared/api";
import { hueStyle } from "../board";
import { ApiError, api, Unauthorized } from "../client";
import { basename, isTyping, relTime, sessionTitle, useNow } from "../format";
import { navigate } from "../route";
import { Markdown } from "./Markdown";

const OPEN_KEY = "foreman.briefing.open";
const kindCol: Record<BriefingItem["kind"], string> = { blocked: "blocked", decide: "decide", review: "review", fyi: "idle" };
const kindText: Record<BriefingItem["kind"], string> = { blocked: "Blocked", decide: "Decide", review: "Review", fyi: "FYI" };
const confLevel = { low: 1, med: 2, high: 3 } as const;

function loadOpen(): boolean {
  try {
    return localStorage.getItem(OPEN_KEY) !== "0";
  } catch {
    return true;
  }
}

export function BriefingPanel({ state, sessions, onUnauthorized }: { state: BriefingState | null; sessions: SessionView[]; onUnauthorized: () => void }) {
  const now = useNow(30_000);
  const [open, setOpenRaw] = useState(loadOpen);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const panel = useRef<HTMLElement>(null);
  const askBox = useRef<HTMLInputElement>(null);
  const setOpen = (o: boolean) => {
    setOpenRaw(o);
    try {
      localStorage.setItem(OPEN_KEY, o ? "1" : "0");
    } catch {}
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      if (e.key === "b") {
        e.preventDefault();
        setOpen(!open);
        if (!open) requestAnimationFrame(() => panel.current?.focus());
      } else if (e.key === "/" && state && state.mode !== "off") {
        e.preventDefault();
        setOpen(true);
        requestAnimationFrame(() => askBox.current?.focus());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!state) return null; // a daemon without the briefer: the board stays as it was
  const b = state.briefing;
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const moved = new Set(state.moved);

  const briefMe = () => {
    setRefreshError(null);
    api.refreshBriefing().catch((e) => {
      if (e instanceof Unauthorized) return onUnauthorized();
      setRefreshError(e instanceof Error ? e.message : String(e));
    });
  };

  if (state.mode === "off") {
    return (
      <section className="brief brief-slim" aria-label="Briefing">
        <BriefMark />
        <span className="text-ink-2">Briefing is off.</span>
        <span className="text-ink-3">Turn it on under Settings (the gear, top right) to get a ranked note of what needs you.</span>
      </section>
    );
  }

  const meta = b ? (
    <span className="flex flex-none items-center gap-2 text-[11.5px] text-ink-3">
      <span title={new Date(b.generated_at).toLocaleString()}>{relTime(b.generated_at, now)}</span>
      <span aria-hidden className="brief-dot" />
      <span>{b.model}</span>
      {state.stale ? (
        <span className="brief-stale" title={moved.size ? `${moved.size} session${moved.size === 1 ? "" : "s"} in it moved on since` : "Other sessions need you since it was written"}>
          Out of date
        </span>
      ) : null}
    </span>
  ) : null;
  const button = (
    <button type="button" className="btn btn-sm flex-none" onClick={briefMe} disabled={state.running} title="Write a new briefing now (uses Claude usage)">
      {state.running ? (
        <>
          <span className="brief-spin" aria-hidden />
          Writing…
        </>
      ) : (
        "Brief me"
      )}
    </button>
  );
  const failure = refreshError ?? (state.error ? `The last briefing run failed (${state.error}).${b ? " Showing the previous one." : ""}` : null);

  if (!b || !open) {
    return (
      <section ref={panel} tabIndex={-1} className="brief brief-slim" aria-label="Briefing" data-running={state.running || undefined}>
        {b ? (
          <button type="button" className="flex flex-none items-center gap-2 text-ink-2 hover:text-white" aria-expanded={false} onClick={() => setOpen(true)} title="Open the briefing (b)">
            <span className="chev chev-side" aria-hidden />
            <BriefMark />
          </button>
        ) : (
          <BriefMark />
        )}
        {b ? (
          <button type="button" className="brief-headline min-w-0 flex-1 truncate text-left text-[14.5px]" onClick={() => setOpen(true)}>
            {b.headline}
          </button>
        ) : (
          <span className="min-w-0 flex-1 truncate text-ink-3">{state.running ? "Writing the first briefing: reading every session…" : failure ?? "No briefing yet. Brief me reads every session and ranks what needs you."}</span>
        )}
        {b && b.items.length ? <span className="flex-none text-[12px] text-ink-2 tabular-nums">{`${b.items.length} for you`}</span> : null}
        {meta}
        {button}
        {state.running ? <span className="scan brief-scan" aria-hidden /> : null}
      </section>
    );
  }

  return (
    <section ref={panel} tabIndex={-1} className="brief brief-open" aria-label="Briefing" data-running={state.running || undefined}>
      <header className="flex items-center gap-3 px-4 pt-2.5 pb-1">
        <button type="button" className="flex flex-none items-center gap-2 text-ink-2 hover:text-white" aria-expanded onClick={() => setOpen(false)} title="Fold the briefing (b)">
          <span className="chev chev-open" aria-hidden />
          <BriefMark />
        </button>
        <span className="flex-1" />
        {meta}
        {button}
      </header>
      <div className="brief-body">
        <p className="brief-headline px-4 text-[17px] leading-snug">{b.headline}</p>
        {failure ? <p className="px-4 pt-1 text-[12px] text-[#ffc2a8]">{failure}</p> : null}
        {b.items.length ? (
          <ol className="mt-2 px-2" aria-label="Needs you, in order">
            {b.items.map((it) => (
              <Item key={it.session} it={it} s={byId.get(it.session) ?? null} moved={moved.has(it.session)} />
            ))}
          </ol>
        ) : (
          <p className="px-4 pt-1.5 text-[13px] text-ink-2">Nothing needs you right now.</p>
        )}
        <Lines b={b} byId={byId} />
        <Answers qa={state.qa} />
      </div>
      <AskBox inputRef={askBox} asking={state.asking} onUnauthorized={onUnauthorized} />
      {state.running ? <span className="scan brief-scan" aria-hidden /> : null}
    </section>
  );
}

/** The briefer's mark: a small violet note glyph + its name. */
function BriefMark() {
  return (
    <span className="flex flex-none items-center gap-1.5 text-[12.5px] font-semibold text-ink">
      <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden className="text-accent">
        <path d="M3 2.5h10v8.2L9.7 14H3z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
        <path d="M5.5 6h5M5.5 8.6h3.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
      Briefing
    </span>
  );
}

function Item({ it, s, moved }: { it: BriefingItem; s: SessionView | null; moved: boolean }) {
  const open = () => s && navigate({ name: "session", id: s.id });
  return (
    <li
      className="brief-item"
      data-col={kindCol[it.kind]}
      data-moved={moved || !s || undefined}
      style={s ? hueStyle(s.project) : undefined}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest("button, a")) open();
      }}
      title={s ? `Open ${sessionTitle(s)}` : "This session has ended"}
    >
      <span className="brief-num tabular-nums">{it.priority}</span>
      <div className="min-w-0">
        <p className="flex items-baseline gap-2">
          <span className="brief-kind col-text">{kindText[it.kind]}</span>
          <span className="min-w-0 truncate text-[13px] font-semibold text-ink">{it.title}</span>
          {s ? <span className="proj-tag">{basename(s.project)}</span> : null}
          {moved ? <span className="flex-none text-[11px] text-ink-3">{s ? "moved on" : "ended"}</span> : null}
        </p>
        <p className="mt-0.5 text-[13px] leading-snug text-ink">{it.ask}</p>
        {it.why ? <p className="mt-0.5 text-[12px] leading-snug text-ink-3">{it.why}</p> : null}
      </div>
      <div className="brief-answer min-w-0">
        {it.recommendation ? (
          <>
            <p className="text-[13px] leading-snug text-ink">
              <span className="text-ink-3">I'd answer: </span>
              {it.recommendation}
            </p>
            <p className="mt-1 flex items-center gap-3 text-[11px] text-ink-3">
              <Copy text={it.recommendation} />
              <Confidence c={it.confidence} />
              {it.reversible ? <span>Reversible</span> : <span className="brief-oneway" title="Hard to undo once done">One-way</span>}
            </p>
          </>
        ) : (
          <p className="text-[12.5px] text-ink-3">No recommendation: open the session.</p>
        )}
      </div>
    </li>
  );
}

function Confidence({ c }: { c: BriefingItem["confidence"] }) {
  const n = confLevel[c];
  return (
    <span className="flex items-center gap-1" title={`${c === "med" ? "Medium" : c === "low" ? "Low" : "High"} confidence in this answer`}>
      <span className="brief-conf" aria-hidden>
        {[1, 2, 3].map((k) => (
          <i key={k} data-on={k <= n || undefined} />
        ))}
      </span>
      {c === "med" ? "medium" : c}
    </span>
  );
}

function Copy({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1400);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <button type="button" className="ship-copy" onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true))} aria-label="Copy the answer">
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

/** Done, stuck and safe-to-ignore: quiet one-liners under the items. */
function Lines({ b, byId }: { b: NonNullable<BriefingState["briefing"]>; byId: Map<string, SessionView> }) {
  const row = (label: string, list: { session: string; line: string }[], col: string) =>
    list.length ? (
      <div className="brief-lines" data-col={col}>
        <span className="col-text flex-none text-[11.5px] font-semibold">{label}</span>
        <ul className="min-w-0 flex-1">
          {list.map((x) => {
            const s = byId.get(x.session);
            return (
              <li key={x.session} className="flex min-w-0 items-center gap-2" style={s ? hueStyle(s.project) : undefined}>
                <span className="proj-dot" aria-hidden />
                {s ? (
                  <a href={`#/s/${encodeURIComponent(s.id)}`} className="min-w-0 truncate hover:text-white" title={sessionTitle(s)}>
                    {x.line}
                  </a>
                ) : (
                  <span className="min-w-0 truncate">{x.line}</span>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    ) : null;
  if (!b.done.length && !b.stuck.length && !b.ignore) return null;
  return (
    <div className="mt-2 space-y-1 px-4 pb-1 text-[12.5px] text-ink-2">
      {row("Stuck", b.stuck, "blocked")}
      {row("Done", b.done, "working")}
      {b.ignore ? <p className="text-[12px] text-ink-3">{`${b.ignore} more ${b.ignore === 1 ? "session is" : "sessions are"} safe to ignore.`}</p> : null}
    </div>
  );
}

function Answers({ qa }: { qa: BriefingState["qa"] }) {
  const end = useRef<HTMLDivElement>(null);
  const last = qa.at(-1)?.at;
  // Only an answer that lands while the page is open scrolls into view; a reload starts at the headline.
  const seen = useRef(last);
  useEffect(() => {
    if (!last || last === seen.current) return;
    seen.current = last;
    end.current?.scrollIntoView({ block: "nearest" });
  }, [last]);
  if (!qa.length) return null;
  return (
    <div className="mt-2 space-y-3 border-t border-line px-4 pt-3 pb-2">
      {qa.slice(-3).map((x) => (
        <div key={x.at}>
          <p className="text-[12.5px] text-ink-3">{x.question}</p>
          <div className="brief-reply mt-1 text-[13px]">
            <Markdown text={x.answer} />
          </div>
        </div>
      ))}
      <div ref={end} />
    </div>
  );
}

function AskBox({ inputRef, asking, onUnauthorized }: { inputRef: React.RefObject<HTMLInputElement | null>; asking: boolean; onUnauthorized: () => void }) {
  const [q, setQ] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const submit = () => {
    const question = q.trim();
    if (!question || asking || pending) return;
    setError(null);
    setPending(question);
    api
      .askBriefing(question)
      .then(() => setQ(""))
      .catch((e) => {
        if (e instanceof Unauthorized) return onUnauthorized();
        setError(e instanceof ApiError ? e.message : String(e));
      })
      .finally(() => setPending(null));
  };
  return (
    <form
      className="brief-ask"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <input
        ref={inputRef}
        className="field h-8 flex-1 py-0 text-[13px]"
        placeholder={pending ? `Thinking about: ${pending}` : "Ask about the team: what is blocking the rate-limit work?"}
        value={pending ? "" : q}
        disabled={!!pending}
        maxLength={2000}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && (e.currentTarget.blur(), e.stopPropagation())}
        aria-label="Ask the briefer about the team"
      />
      {pending || asking ? (
        <span className="flex flex-none items-center gap-2 text-[12px] text-ink-3">
          <span className="brief-spin" aria-hidden />
          Thinking…
        </span>
      ) : (
        <span className="kbd flex-none" title="Jump here with /">
          /
        </span>
      )}
      <button type="submit" className="btn btn-sm flex-none" disabled={!q.trim() || !!pending || asking}>
        Ask
      </button>
      {error ? <p className="basis-full text-[12px] text-[#ffc2a8]">{error}</p> : null}
    </form>
  );
}
