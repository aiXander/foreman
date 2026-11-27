// The right column: what the agent declared through Foreman (brief/progress, items needing the
// human, decisions, handover), what was sent to it, Pause/Stop and the session's page. Shown only
// when one of those exists; the message box itself sits under the thread.
import type { SessionView } from "../../shared/api";
import { clock, dateTime, describeActivity, relPath, relTime, stateLabel } from "../format";
import { Controls } from "./Controls";
import { Deliveries } from "./Deliveries";
import { Items } from "./Items";
import type { useCardData } from "./useCardData";
import { Brief, Handover } from "./Work";

type CardData = ReturnType<typeof useCardData>;

/** Whether the right column has anything to show for this session. */
export function hasCard(d: CardData, hasPage: boolean): boolean {
  const w = d.work;
  return hasPage || d.batches.length > 0 || (w !== null && (w.brief !== null || w.progress !== null || w.items.length > 0 || w.handover !== null));
}

export function CardColumn({
  s,
  d,
  now,
  pageTitle,
  onOpenPage,
  onOpenTerminal,
  onUnauthorized,
}: {
  s: SessionView;
  d: CardData;
  now: number;
  pageTitle: string | null;
  onOpenPage: () => void;
  onOpenTerminal: (() => void) | null;
  onUnauthorized: () => void;
}) {
  const { work, batches, activity, reload, t } = d;
  return (
    <aside className="w-[24rem] flex-none overflow-y-auto border-l border-line bg-ground-2/50 px-4 pt-1 pb-8" aria-label="Agent card">
      <section className="strip mt-4 px-3.5 py-3" data-state={s.state}>
        <p className="text-[13.5px] font-medium text-white">
          {s.current_tool ? (
            <>
              <span className="text-ink-2">Running </span>
              <span className="font-mono text-[12.5px]">{s.current_tool}</span>
            </>
          ) : (
            <span className="sig-text">{stateLabel[s.state]}</span>
          )}
          {s.subagents_active > 0 ? <span className="font-normal text-ink-2">{`, ${s.subagents_active} subagent${s.subagents_active === 1 ? "" : "s"}`}</span> : null}
        </p>
        <p className="mt-0.5 text-[12px] text-ink-3">{s.capabilities.label}</p>
        {s.failure_streak >= 3 ? <p className="mt-2 rounded-md bg-warn-bg px-2.5 py-1.5 text-[12.5px]">{`${s.failure_streak} consecutive tool failures`}</p> : null}
        <Controls s={s} now={now} onOpenTerminal={onOpenTerminal ?? (() => {})} onUnauthorized={onUnauthorized} />
      </section>
      {pageTitle ? (
        <button type="button" onClick={onOpenPage} className="surface mt-3 flex w-full items-center gap-2 px-3.5 py-2.5 text-left text-[13px] hover:border-line-2">
          <span className="text-ink-3">Page</span>
          <span className="min-w-0 flex-1 truncate text-ink">{pageTitle}</span>
          <span className="btn-link text-[12.5px]">Open</span>
        </button>
      ) : null}
      {work && (work.brief || work.progress) ? <Brief w={work} now={now} /> : null}
      {work ? <Items session={s.id} items={work.items} t={t} now={now} reload={reload} onUnauthorized={onUnauthorized} /> : null}
      {work ? <Handover w={work} now={now} /> : null}
      <Deliveries s={s} batches={batches} now={now} onOpenTerminal={onOpenTerminal} onChanged={reload} onUnauthorized={onUnauthorized} />
      <details className="mt-7 text-[12.5px]">
        <summary className="cursor-pointer text-ink-3">Details and activity</summary>
        <dl className="mt-2.5 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1.5">
          {detailRows(s).map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-ink-3">{k}</dt>
              <dd className="min-w-0 break-words text-ink">{v}</dd>
            </div>
          ))}
        </dl>
        {activity && activity.length > 0 ? (
          <ol className="mt-3 space-y-0.5">
            {[...activity].reverse().map((a) => {
              const [what, extra] = describeActivity(a);
              return (
                <li key={a.seq} className="grid grid-cols-[4rem_minmax(0,1fr)] gap-2">
                  <span className="font-mono text-[11px] text-ink-3 tabular-nums">{clock(a.ts)}</span>
                  <span className="min-w-0 truncate text-ink-2" title={a.paths.map((p) => relPath(p, s.project)).join(", ")}>
                    {what}
                    {a.tool ? <span className="font-mono text-[11.5px]">{` ${a.tool}`}</span> : null}
                    {extra ? <span className="text-ink-3">{`, ${extra}`}</span> : null}
                  </span>
                </li>
              );
            })}
          </ol>
        ) : null}
      </details>
      {s.last_event_at ? <p className="mt-2 text-[11.5px] text-ink-3">{`Last hook event ${relTime(s.last_event_at, now)}`}</p> : null}
    </aside>
  );
}

function detailRows(s: SessionView): [string, string][] {
  const rows: [string, string | null][] = [
    ["Model", s.model],
    ["Directory", s.cwd],
    ["Process", s.process === "alive" ? "Running" : s.process === "dead" ? "Not running" : "Unknown"],
    ["Run started", dateTime(s.started_at)],
    ["Run ended", s.ended_at ? `${dateTime(s.ended_at)}${s.end_reason ? `, ${s.end_reason}` : ""}` : null],
    ["Terminal", s.terminal_state === null ? null : s.terminal_state === "live" ? "Live" : "Exited"],
    ["Claude session", s.native_id],
  ];
  return rows.filter((r): r is [string, string] => r[1] !== null);
}
