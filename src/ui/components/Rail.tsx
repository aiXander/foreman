// The narrow rail beside an open session: the board's cards in board order, one or two lines each,
// so the human hops between sessions (or j/k) without going back to the board. Below 1400 px it
// narrows to coloured marks only.
import type { SessionView, Triage } from "../../shared/api";
import { type Cleared, columnName, hueStyle, triageOf } from "../board";
import { sessionTitle } from "../format";
import { href } from "../route";

/** The rail's one line under a title: what its column is about. */
function line(s: SessionView, t: Triage): string | null {
  if (t === "blocked") return s.triage_reason;
  if (t === "working") return s.doing ?? s.task;
  if (t === "idle") return null;
  return s.digest?.headline ?? s.preview ?? s.triage_reason;
}

export function Rail({ sessions, cleared, active }: { sessions: SessionView[]; cleared: Cleared; active: string }) {
  let prev: Triage | null = null;
  return (
    <nav className="rail" aria-label="Sessions">
      {sessions.map((s) => {
        const t = triageOf(s, cleared);
        const head = t !== prev ? (
          <p key={`h-${t}`} className="rail-head col-text" data-col={t}>
            {columnName[t]}
          </p>
        ) : null;
        prev = t;
        const sub = line(s, t);
        return [
          head,
          <a
            key={s.id}
            href={href({ name: "session", id: s.id })}
            className="rail-item"
            data-col={t}
            aria-current={s.id === active ? "page" : undefined}
            style={hueStyle(s.project)}
            title={`${sessionTitle(s)}${sub ? `\n${sub}` : ""}`}
          >
            <span className="rail-mark" aria-hidden />
            <span className="rail-text min-w-0 flex-1">
              <span className={`block truncate text-[12.5px] ${t === "idle" ? "text-ink-3" : "text-ink"}`}>{sessionTitle(s)}</span>
              {sub ? <span className={`block truncate text-[11.5px] ${t === "blocked" ? "col-text" : "text-ink-3"}`}>{sub}</span> : null}
            </span>
          </a>,
        ];
      })}
    </nav>
  );
}
