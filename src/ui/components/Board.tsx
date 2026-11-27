// The landing view (#/): every session as a compact card in columns by triage — Blocked · Decide ·
// Review · Working — with Idle collapsed in a strip underneath. No transcript text: a card shows the
// turn's digest (or what the agent is doing), and can be cleared or opened without reading it.
// Keys live here (h/j/k/l or arrows, e, Enter/o, g); App owns the selection so it survives a visit
// to a session and back.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { SessionView, Triage } from "../../shared/api";
import { type Cleared, clearable, COLUMNS, columnEmpty, columnName, hueStyle, triageOf } from "../board";
import { ago, basename, isTyping, lastMoved, sessionTitle, useNow } from "../format";
import { navigate } from "../route";
import { Asks, Elapsed, Notes, OutcomeMark, Ship, SourceTag } from "./Digest";

export function Board({
  sessions,
  cleared,
  onClear,
  sel,
  setSel,
}: {
  /** Already filtered and in board order. */
  sessions: SessionView[];
  cleared: Cleared;
  onClear: (list: SessionView[]) => void;
  sel: string | null;
  setSel: (id: string | null) => void;
}) {
  const now = useNow(30_000);
  const [idleOpen, setIdleOpen] = useState(false);
  const cols = useMemo(() => {
    const by: Record<Triage, SessionView[]> = { blocked: [], decide: [], review: [], working: [], idle: [] };
    for (const s of sessions) by[triageOf(s, cleared)].push(s);
    return by;
  }, [sessions, cleared]);

  // Keyboard grid: the four columns, plus Idle while its drawer is open.
  const grid = useMemo(() => [...COLUMNS, ...(idleOpen ? (["idle"] as const) : [])].map((c) => cols[c]), [cols, idleOpen]);
  useBoardKeys(grid, sel, setSel, cleared, onClear, cols);

  const board = useRef<HTMLDivElement>(null);
  useFlip(board, sessions, cleared);
  useEffect(() => {
    if (sel) document.querySelector(`[data-card="${CSS.escape(sel)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  if (sessions.length === 0) return null;
  return (
    <div ref={board} className="flex h-full min-h-0 flex-col">
      <div className="board-cols min-h-0 flex-1" style={{ gridTemplateColumns: COLUMNS.map((c) => (cols[c].length ? "minmax(0,1fr)" : "minmax(9.5rem,0.42fr)")).join(" ") }}>
        {COLUMNS.map((c) => (
          <section key={c} className="board-col" data-col={c} data-empty={cols[c].length === 0} aria-label={columnName[c]}>
            <header className="col-head">
              <span className="col-bar" aria-hidden />
              <h2 className="col-text text-[12.5px] font-semibold">{columnName[c]}</h2>
              <span className="text-[12px] text-ink-3 tabular-nums">{cols[c].length || ""}</span>
              <span className="flex-1" />
              {c === "review" && cols.review.length > 1 ? (
                <button type="button" className="btn btn-sm" onClick={() => onClear(cols.review)} title="Mark every Review card read">
                  Clear all
                </button>
              ) : null}
            </header>
            <div className="col-body">
              {cols[c].length === 0 ? <p className="px-1 pt-1 text-[12.5px] text-ink-3">{columnEmpty[c]}</p> : null}
              {cols[c].map((s) => (
                <Card key={s.id} s={s} col={c} now={now} selected={s.id === sel} onClear={() => onClear([s])} />
              ))}
            </div>
          </section>
        ))}
      </div>
      <IdleStrip list={cols.idle} open={idleOpen} setOpen={setIdleOpen} sel={sel} now={now} />
    </div>
  );
}

/** One session, compact: title, project, age; then what the column is about. */
function Card({ s, col, now, selected, onClear }: { s: SessionView; col: Triage; now: number; selected: boolean; onClear: () => void }) {
  const d = s.digest;
  const open = () => navigate({ name: "session", id: s.id });
  return (
    <article
      data-card={s.id}
      data-col={col}
      data-selected={selected || undefined}
      className="card"
      style={hueStyle(s.project)}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest("button, a")) open();
      }}
    >
      <div className="flex items-center gap-2">
        {d && (col === "decide" || col === "review") ? <OutcomeMark d={d} /> : null}
        {col === "working" ? <span className="lamp" data-state="working" /> : null}
        {col === "blocked" ? <span className="lamp" data-state="waiting_permission" /> : null}
        <a href={`#/s/${encodeURIComponent(s.id)}`} className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink hover:text-white" title={sessionTitle(s)}>
          {sessionTitle(s)}
        </a>
        <ProjectTag project={s.project} />
        <span className="w-7 flex-none text-right text-[11px] text-ink-3 tabular-nums" title={lastMoved(s)}>
          {col === "working" ? null : ago(lastMoved(s) || null, now)}
        </span>
      </div>
      <CardBody s={s} col={col} />
      {s.unsent > 0 ? <p className="mt-1.5 text-[11.5px] text-accent">{`${s.unsent} staged, not sent`}</p> : null}
      {clearable(col) ? (
        <div className="card-actions">
          {d ? <SourceTag d={d} /> : null}
          <button type="button" className="btn btn-sm" onClick={onClear} title="Mark read (e)">
            Clear
          </button>
        </div>
      ) : null}
    </article>
  );
}

function CardBody({ s, col }: { s: SessionView; col: Triage }) {
  const d = s.digest;
  if (col === "blocked") {
    return (
      <div className="mt-1 text-[12.5px] leading-snug">
        <p className="col-text line-clamp-3 font-medium">{s.triage_reason ?? "Waiting for you"}</p>
        {s.task ? <p className="mt-1 line-clamp-1 text-ink-3">{s.task}</p> : null}
      </div>
    );
  }
  if (col === "working") {
    return (
      <div className="mt-1 text-[12.5px] leading-snug">
        {s.task ? <p className="line-clamp-2 text-ink-2">{s.task}</p> : s.preview ? <p className="line-clamp-1 text-ink-3">{s.preview}</p> : null}
        <p className="mt-1 flex items-center gap-2 text-[11.5px] text-ink-3">
          <span className="doing min-w-0 flex-1 truncate font-mono">{s.doing ?? s.current_tool ?? "Thinking"}</span>
          {s.turn_tools ? <span className="flex-none tabular-nums">{`${s.turn_tools} tools`}</span> : null}
          <span className="flex-none text-ink-2">
            <Elapsed since={s.turn_started_at} />
          </span>
        </p>
        <span className="scan" aria-hidden />
      </div>
    );
  }
  if (!d) {
    const line = s.preview ?? s.triage_reason;
    return line ? <p className={`mt-1 line-clamp-2 text-[12.5px] leading-snug ${col === "idle" ? "text-ink-3" : "text-ink-2"}`}>{line}</p> : null;
  }
  return (
    <div className="mt-1 text-[12.5px] leading-snug">
      <p className={`line-clamp-2 ${col === "review" ? "text-ink-2" : "text-ink"}`}>{d.headline}</p>
      {col === "decide" ? <Asks asks={d.asks} clamp /> : null}
      <Ship ship={d.ship} />
      <Notes notes={d.notes.slice(0, col === "decide" ? 2 : 1)} clamp />
    </div>
  );
}

function ProjectTag({ project }: { project: string }) {
  return (
    <span className="proj-tag" style={hueStyle(project)} title={project}>
      {basename(project)}
    </span>
  );
}

/** Idle sessions: one quiet line of pills; open it for the full list. */
function IdleStrip({ list, open, setOpen, sel, now }: { list: SessionView[]; open: boolean; setOpen: (o: boolean) => void; sel: string | null; now: number }) {
  return (
    <section className={`idle-strip ${open ? "idle-open" : ""}`} aria-label="Idle">
      <div className="flex items-center gap-3 px-4 py-2">
        <button type="button" className="flex flex-none items-center gap-2 text-[12.5px] font-medium text-ink-2 hover:text-white" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className={`chev ${open ? "chev-open" : ""}`} aria-hidden />
          Idle
          <span className="font-normal text-ink-3 tabular-nums">{list.length}</span>
        </button>
        {!open ? (
          <div className="idle-pills min-w-0 flex-1">
            {list.map((s) => (
              <a key={s.id} href={`#/s/${encodeURIComponent(s.id)}`} className="idle-pill" style={hueStyle(s.project)} title={`${sessionTitle(s)} (${basename(s.project)})`}>
                {sessionTitle(s)}
              </a>
            ))}
          </div>
        ) : (
          <span className="flex-1" />
        )}
        <KeyLegend />
      </div>
      {open ? (
        <div className="idle-grid">
          {list.map((s) => (
            <a key={s.id} href={`#/s/${encodeURIComponent(s.id)}`} data-card={s.id} data-selected={s.id === sel || undefined} className={`idle-row ${s.state === "dead" ? "opacity-60" : ""}`} style={hueStyle(s.project)}>
              <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink-2">{sessionTitle(s)}</span>
              <ProjectTag project={s.project} />
              <span className="w-7 flex-none text-right text-[11px] text-ink-3 tabular-nums">{ago(lastMoved(s) || null, now)}</span>
            </a>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function KeyLegend() {
  const k = (keys: string[], what: string) => (
    <span className="flex items-center gap-1">
      {keys.map((x) => (
        <span key={x} className="kbd">
          {x}
        </span>
      ))}
      {what}
    </span>
  );
  return (
    <div className="hidden flex-none items-center gap-3 text-[11px] text-ink-3 xl:flex" aria-label="Keys">
      {k(["h", "j", "k", "l"], "move")}
      {k(["e"], "clear")}
      {k(["↵"], "open")}
      {k(["g"], "needs you")}
    </div>
  );
}

/** Board keys; none fire while typing. Columns are the grid's x axis, cards its y axis. */
function useBoardKeys(grid: SessionView[][], sel: string | null, setSel: (id: string | null) => void, cleared: Cleared, onClear: (l: SessionView[]) => void, cols: Record<Triage, SessionView[]>) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      const x = grid.findIndex((c) => c.some((s) => s.id === sel));
      const y = x >= 0 ? grid[x]!.findIndex((s) => s.id === sel) : -1;
      const first = () => grid.find((c) => c.length)?.[0];
      const pick = (s: SessionView | undefined) => {
        e.preventDefault();
        if (s) setSel(s.id);
      };
      const step = (dx: number) => {
        for (let nx = x + dx; nx >= 0 && nx < grid.length; nx += dx) if (grid[nx]!.length) return grid[nx]![Math.min(Math.max(y, 0), grid[nx]!.length - 1)];
        return undefined;
      };
      switch (e.key) {
        case "j":
        case "ArrowDown":
          return pick(x < 0 ? first() : grid[x]![Math.min(y + 1, grid[x]!.length - 1)]);
        case "k":
        case "ArrowUp":
          return pick(x < 0 ? first() : grid[x]![Math.max(y - 1, 0)]);
        case "l":
        case "ArrowRight":
          return pick(x < 0 ? first() : step(1));
        case "h":
        case "ArrowLeft":
          return pick(x < 0 ? first() : step(-1));
        case "g":
          return pick(cols.blocked[0] ?? cols.decide[0]);
        case "e": {
          if (x < 0) return;
          const s = grid[x]![y]!;
          if (!clearable(triageOf(s, cleared))) return;
          e.preventDefault();
          // The cleared card leaves its column: select its neighbour so `e e e` sweeps a column.
          const next = grid[x]![y + 1] ?? grid[x]![y - 1];
          onClear([s]);
          setSel(next?.id ?? null);
          return;
        }
        case "Enter":
        case "o":
          if (x < 0 || (e.target instanceof HTMLElement && e.target.closest("a, button"))) return;
          e.preventDefault();
          return navigate({ name: "session", id: sel! });
        case "Escape":
          return setSel(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [grid, sel, setSel, cleared, onClear, cols]);
}

/**
 * Cards glide to their new place when a session changes column (FLIP): positions are read during
 * render (the DOM is still the old one), then each moved card is animated from its old spot with
 * a transform. Cheap: ~dozens of rects, transforms only, skipped for reduced motion.
 */
function useFlip(root: React.RefObject<HTMLDivElement | null>, sessions: SessionView[], cleared: Cleared) {
  const before = useRef(new Map<string, { col: string | undefined; x: number; y: number }>());
  const key = sessions.map((s) => `${s.id}:${s.triage}`).join("|") + JSON.stringify(cleared);
  const last = useRef(key);
  if (root.current && key !== last.current) {
    before.current.clear();
    for (const el of root.current.querySelectorAll<HTMLElement>("article[data-card]")) {
      const r = el.getBoundingClientRect();
      before.current.set(el.dataset.card!, { col: el.dataset.col, x: r.left, y: r.top });
    }
  }
  useLayoutEffect(() => {
    if (key === last.current) return;
    last.current = key;
    if (!root.current || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const el of root.current.querySelectorAll<HTMLElement>("article[data-card]")) {
      const b = before.current.get(el.dataset.card!);
      if (!b) {
        el.animate([{ opacity: 0, transform: "scale(0.97)" }, { opacity: 1, transform: "none" }], { duration: 260, easing: "cubic-bezier(0.2,0.8,0.2,1)" });
        continue;
      }
      // Only cards that changed column glide; a column's own scroll never animates.
      if (b.col === el.dataset.col) continue;
      const r = el.getBoundingClientRect();
      const dx = b.x - r.left;
      const dy = b.y - r.top;
      if (Math.abs(dx) + Math.abs(dy) < 2) continue;
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: 380, easing: "cubic-bezier(0.2,0.8,0.2,1)" });
    }
  }, [key, root]);
}
