// A finished turn boiled down (SessionView.digest), in one visual language for the board card and
// the session view's brief: outcome mark, headline, asks (what the human must answer), ship chips
// (commands the human runs, with copy), notes. All digest strings are plain text, never Markdown.
import { useEffect, useState } from "react";
import type { Digest, SessionView } from "../../shared/api";
import { columnName } from "../board";
import { elapsed } from "../format";

const outcomeText: Record<Digest["outcome"], string> = { done: "Done", partial: "Partly done", failed: "Failed", question: "Has a question", unknown: "Outcome unclear" };

/** done ✓ · partial ◐ · failed ✕ · question ? · unknown ○ — a glyph tinted by outcome. */
export function OutcomeMark({ d, size = 14 }: { d: Digest; size?: number }) {
  const label = `${outcomeText[d.outcome]} (summary from ${d.source === "model" ? "a model" : "rules"})`;
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" className="outcome flex-none" data-outcome={d.outcome} role="img" aria-label={label}>
      <title>{label}</title>
      <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.4" opacity={d.outcome === "unknown" ? 0.6 : 0.9} />
      {d.outcome === "done" ? <path d="M4.8 8.3l2.1 2.1 4.3-4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /> : null}
      {d.outcome === "partial" ? <path d="M8 1v14a7 7 0 0 0 0-14z" fill="currentColor" /> : null}
      {d.outcome === "failed" ? <path d="M5.6 5.6l4.8 4.8m0-4.8l-4.8 4.8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /> : null}
      {d.outcome === "question" ? <path d="M6.2 6.2a1.9 1.9 0 1 1 2.6 1.8c-.5.2-.8.6-.8 1.1v.4M8 11.6v.1" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /> : null}
    </svg>
  );
}

/** Where the digest came from, discreetly: rules (free) or a model (opt-in, spends usage). */
export function SourceTag({ d }: { d: Digest }) {
  return (
    <span className="flex-none text-[10px] text-ink-3/70" title={d.source === "model" ? "Summarised by a small model" : "Extracted by rules from the reply"}>
      {d.source === "model" ? "AI" : "rules"}
    </span>
  );
}

/** What the agent wants from the human: one short line each, with the ask marker. */
export function Asks({ asks, clamp }: { asks: string[]; clamp: boolean }) {
  if (!asks.length) return null;
  return (
    <ul className="asks mt-1.5 space-y-1" aria-label="Asks you">
      {asks.map((a, i) => (
        <li key={i} className="flex gap-2">
          <span aria-hidden className="ask-mark" />
          <span className={`min-w-0 ${clamp ? "line-clamp-2" : ""}`}>{a}</span>
        </li>
      ))}
    </ul>
  );
}

/** Commands the human runs: monospace chips with a copy button. */
export function Ship({ ship }: { ship: string[] }) {
  if (!ship.length) return null;
  return (
    <ul className="mt-1.5 flex flex-col items-start gap-1" aria-label="You ship">
      {ship.map((c, i) => (
        <li key={i} className="max-w-full">
          <ShipChip cmd={c} />
        </li>
      ))}
    </ul>
  );
}

function ShipChip({ cmd }: { cmd: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1400);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <span className="ship-chip">
      <span aria-hidden className="text-ink-3">$</span>
      <code className="min-w-0 truncate" title={cmd}>
        {cmd}
      </code>
      <button
        type="button"
        className="ship-copy"
        aria-label={`Copy: ${cmd}`}
        onClick={(e) => {
          e.stopPropagation();
          void navigator.clipboard?.writeText(cmd).then(() => setCopied(true));
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </span>
  );
}

/** Worth knowing, no action needed: de-emphasised. */
export function Notes({ notes, clamp }: { notes: string[]; clamp: boolean }) {
  if (!notes.length) return null;
  return (
    <ul className="mt-1.5 space-y-0.5 text-ink-3" aria-label="Notes">
      {notes.map((n, i) => (
        <li key={i} className={`flex gap-1.5 ${clamp ? "line-clamp-1" : ""}`}>
          <span aria-hidden className="flex-none">–</span>
          <span className="min-w-0">{n}</span>
        </li>
      ))}
    </ul>
  );
}

/** A turn's running time, ticking every second on its own (the rest of the card doesn't re-render). */
export function Elapsed({ since }: { since: string | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!since) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [since]);
  const text = elapsed(since, now);
  return text ? <span className="tabular-nums">{text}</span> : null;
}

/**
 * The session view's brief: what this session amounts to right now, read before (or instead of)
 * the conversation under it. Same pieces as the board card, at reading size.
 */
export function DigestPanel({ s, triage, onOpenTerminal }: { s: SessionView; triage: SessionView["triage"]; onOpenTerminal: (() => void) | null }) {
  const d = s.digest;
  return (
    <section className="brief-panel enter mb-7" data-col={triage} aria-label="Brief">
      <p className="flex items-center gap-2 text-[12px] font-medium">
        <span className="col-text">{columnName[triage]}</span>
        {s.triage_reason && triage !== "blocked" ? <span className="font-normal text-ink-3">{s.triage_reason}</span> : null}
        <span className="flex-1" />
        {d && triage !== "working" ? <SourceTag d={d} /> : null}
      </p>
      {triage === "blocked" ? (
        <div className="mt-2 flex flex-wrap items-start gap-3">
          <p className="min-w-0 flex-1 text-[16px] leading-snug font-medium text-white">{s.triage_reason ?? "This session is waiting for you."}</p>
          {onOpenTerminal ? (
            <button type="button" className="btn flex-none" onClick={onOpenTerminal}>
              Open the terminal
            </button>
          ) : null}
        </div>
      ) : null}
      {triage === "working" ? (
        <div className="mt-2">
          {s.task ? <p className="text-[15px] leading-snug text-white">{s.task}</p> : null}
          <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-ink-3">
            <span className="lamp" data-state="working" />
            <span className="min-w-0 truncate font-mono text-[12px] text-ink-2">{s.doing ?? s.current_tool ?? "Working"}</span>
            <Elapsed since={s.turn_started_at} />
            {s.turn_tools ? <span>{`${s.turn_tools} tool call${s.turn_tools === 1 ? "" : "s"}`}</span> : null}
          </p>
        </div>
      ) : null}
      {d && triage !== "working" ? (
        <div className="mt-2.5 text-[14px] leading-snug">
          <p className="flex gap-2.5 text-[15.5px] leading-snug text-white">
            <span className="mt-[3px]">
              <OutcomeMark d={d} size={16} />
            </span>
            <span className="min-w-0">{d.headline}</span>
          </p>
          <div className="pl-[26px]">
            <Asks asks={d.asks} clamp={false} />
            <Ship ship={d.ship} />
            <Notes notes={d.notes} clamp={false} />
          </div>
        </div>
      ) : null}
      {!d && triage !== "working" && triage !== "blocked" ? <p className="mt-2 text-[14px] leading-snug text-ink-2">{s.preview ?? "No summary of the latest turn yet."}</p> : null}
    </section>
  );
}
