// The bar over every route: the mark (back to the board), the one-line summary of what needs the
// human, the project filter as hue-coded chips, pinned pages, Launch and Settings.
import type { PinView, SessionView } from "../../shared/api";
import { type Cleared, COLUMNS, columnCount, hueStyle, triageOf } from "../board";
import { basename } from "../format";
import { href, type Route } from "../route";
import { SettingsButton } from "./Settings";

/** The Foreman mark: a gradient tile with an F. */
export function Logo({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className="flex-none drop-shadow-[0_0_12px_rgb(165_151_255/0.35)]">
      <defs>
        <linearGradient id="foreman-logo" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#c3b9ff" />
          <stop offset="1" stopColor="#7f8cff" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="8" fill="url(#foreman-logo)" />
      <path d="M10 9h13v3.4h-9.2v3.2h7.6V19h-7.6v5H10z" fill="#0c0a1f" />
    </svg>
  );
}

export function TopBar({
  sessions,
  all,
  cleared,
  projects,
  filter,
  setFilter,
  pins,
  route,
  onUnauthorized,
}: {
  /** Filtered by project. */
  sessions: SessionView[];
  all: SessionView[];
  cleared: Cleared;
  projects: string[];
  filter: string | null;
  setFilter: (p: string | null) => void;
  pins: PinView[];
  route: Route;
  onUnauthorized: () => void;
}) {
  const count = (c: (typeof COLUMNS)[number]) => sessions.filter((s) => triageOf(s, cleared) === c).length;
  const counts = COLUMNS.map((c) => [c, count(c)] as const);
  const calm = counts[0]![1] + counts[1]![1] === 0;
  return (
    <header className="topbar">
      <a href={href({ name: "overview" })} className="flex flex-none items-center gap-2 text-[14px] font-semibold tracking-tight text-ink hover:text-white" title="The board (Esc)">
        <Logo size={20} />
        Foreman
      </a>
      <p className="summary min-w-0 truncate" aria-label="Summary">
        {sessions.length === 0 ? (
          <span className="text-ink-3">No sessions</span>
        ) : (
          counts.map(([c, n], i) => (
            <span key={c} data-col={c} data-zero={n === 0} className="summary-part">
              {i ? <span className="summary-sep" aria-hidden /> : null}
              <b className="col-text tabular-nums">{n}</b> {columnCount[c]}
            </span>
          ))
        )}
        {sessions.length && calm ? <span className="ml-3 text-ink-3">Nothing needs you.</span> : null}
      </p>
      <span className="flex-1" />
      {projects.length > 1 ? (
        <nav className="proj-filter" aria-label="Filter by project">
          <button type="button" aria-pressed={filter === null} onClick={() => setFilter(null)}>
            All
          </button>
          {projects.map((p) => (
            <button key={p} type="button" aria-pressed={filter === p} style={hueStyle(p)} title={p} onClick={() => setFilter(filter === p ? null : p)}>
              <span className="proj-dot" aria-hidden />
              {basename(p)}
              <span className="text-ink-3 tabular-nums">{all.filter((s) => s.project === p).length}</span>
            </button>
          ))}
        </nav>
      ) : null}
      {pins.length ? <Pages pins={pins} all={all} activePin={route.name === "page" ? route.id : null} /> : null}
      <a href={href({ name: "launch" })} className={`btn btn-sm flex-none ${route.name === "launch" ? "btn-on" : ""}`}>
        <span aria-hidden className="-ml-0.5 text-[14px] leading-none text-accent">
          +
        </span>
        Launch
      </a>
      <SettingsButton onUnauthorized={onUnauthorized} />
    </header>
  );
}

/** Pages pinned by foreman_page calls; they outlive the session that mounted them. */
function Pages({ pins, all, activePin }: { pins: PinView[]; all: SessionView[]; activePin: string | null }) {
  return (
    <details className="relative flex-none">
      <summary className={`btn btn-sm ${activePin ? "btn-on" : ""}`}>{`Pages ${pins.length}`}</summary>
      <ul className="surface absolute top-9 right-0 z-30 w-72 py-1.5">
        {pins.map((p) => {
          const agent = all.find((s) => s.id === p.session) ?? null;
          const live = agent !== null && agent.state !== "dead";
          return (
            <li key={p.pin_id}>
              <a
                href={href({ name: "page", id: p.pin_id })}
                aria-current={activePin === p.pin_id ? "page" : undefined}
                title={p.path}
                className="flex items-center gap-2.5 px-3.5 py-1.5 text-[13px] text-ink-2 hover:bg-panel-2 hover:text-ink aria-[current=page]:text-white"
              >
                <span className="lamp" data-state={live ? agent.state : "unknown"} data-hollow={!live} />
                <span className="min-w-0 flex-1 truncate">{p.title}</span>
                {live ? null : <span className="flex-none text-[11px] text-ink-3">no agent</span>}
              </a>
            </li>
          );
        })}
      </ul>
    </details>
  );
}
