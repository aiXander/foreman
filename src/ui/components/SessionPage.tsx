// An open session (#/s/<id>, beside the rail): its header, then one of three views. Thread = the
// brief (digest) over the conversation (centre) + the agent's card (right, when it has one);
// Terminal = the managed terminal; Page = its mounted page with the bound agent's card beside it.
import type { SessionView, Triage } from "../../shared/api";
import { basename, modeLabel, relTime, sessionTitle, stateLabel, useNow } from "../format";
import { navigate } from "../route";
import { CardColumn, hasCard } from "./CardColumn";
import { DigestPanel } from "./Digest";
import { PagePane, type PagePin } from "./PagePane";
import { SideCard } from "./SideCard";
import { TerminalPane } from "./TerminalPane";
import { Thread } from "./Thread";
import { Tray } from "./Tray";
import { useCardData } from "./useCardData";

export type ViewMode = "thread" | "terminal" | "page";

/** The session's mounted page, resolved by App from its pin (the bound agent may be another session). */
export interface SessionPageMount {
  pin: PagePin;
  agent: SessionView | null;
  rev: number;
}

export function SessionPage({
  s,
  triage,
  page,
  threadRev,
  mode,
  setMode,
  onUnauthorized,
}: {
  s: SessionView;
  /** The board column it shows in (a just-cleared session is already idle). */
  triage: Triage;
  page: SessionPageMount | null;
  threadRev: number;
  mode: ViewMode;
  /** Sets the view for this session (or `id`, when a page's agent is another session). */
  setMode: (m: ViewMode, id?: string) => void;
  onUnauthorized: () => void;
}) {
  const now = useNow();
  const d = useCardData(s, onUnauthorized);
  const hasTerminal = s.mode === "managed" && s.terminal_id !== null;
  const modes: ViewMode[] = ["thread", ...(hasTerminal ? (["terminal"] as const) : []), ...(page ? (["page"] as const) : [])];
  const current = modes.includes(mode) ? mode : "thread";
  const since = relTime(s.state_since, now);
  const openTerminal = hasTerminal ? () => setMode("terminal") : null;

  let body: React.ReactNode;
  if (current === "terminal") {
    body = <TerminalPane terminalId={s.terminal_id!} />;
  } else if (current === "page" && page) {
    body = <PagePane pin={page.pin} agent={page.agent} rev={page.rev} onOpenCard={() => setMode("thread")} onUnauthorized={onUnauthorized} side={pageSide(s, page.agent, setMode, onUnauthorized)} />;
  } else {
    const reply = d.steerable ? (
      <Tray session={s.id} t={d.t} reload={d.reload} onUnauthorized={onUnauthorized} />
    ) : (
      <div className="surface px-4 py-3" aria-label="Reply">
        <textarea disabled rows={2} placeholder="Reply to the agent…" className="field block w-full resize-none py-2" aria-label="Reply (not available yet)" />
        <p className="mt-1.5 text-[12px] text-ink-3">Replies to sessions in external terminals arrive in the next phase.</p>
      </div>
    );
    body = (
      <div className="flex h-full min-h-0">
        <Thread key={s.id} s={s} rev={threadRev} brief={<DigestPanel s={s} triage={triage} onOpenTerminal={openTerminal} />} replyBox={reply} onUnauthorized={onUnauthorized} />
        {hasCard(d, page !== null) ? <CardColumn s={s} d={d} now={now} pageTitle={page?.pin.title ?? null} onOpenPage={() => setMode("page")} onOpenTerminal={openTerminal} onUnauthorized={onUnauthorized} /> : null}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center gap-x-3 border-b border-line bg-ground-2/60 px-6 py-2.5">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[16px] leading-tight font-semibold tracking-tight text-white" title={sessionTitle(s)}>
            {sessionTitle(s)}
          </h1>
          <p className="mt-0.5 flex min-w-0 items-center gap-2 text-[12px] text-ink-3" data-state={s.state}>
            <span className="truncate" title={s.project}>
              {basename(s.project)}
            </span>
            <span className="sig-text flex-none">{stateLabel[s.state]}</span>
            {since ? <span className="flex-none">{since}</span> : null}
            <span className="flex-none">{modeLabel[s.mode]}</span>
          </p>
        </div>
        <ViewSeg modes={modes} mode={current} setMode={setMode} />
      </header>
      <div className="min-h-0 flex-1">{body}</div>
    </div>
  );
}

/** The bound agent's card beside the page: this session's own, or the pin's agent elsewhere. */
function pageSide(s: SessionView, agent: SessionView | null, setMode: (m: ViewMode, id?: string) => void, onUnauthorized: () => void) {
  if (!agent || agent.state === "dead") return null;
  const open = (m: ViewMode) => () => {
    setMode(m, agent.id);
    if (agent.id !== s.id) navigate({ name: "session", id: agent.id });
  };
  const terminal = agent.mode === "managed" && agent.terminal_id ? open("terminal") : null;
  return <SideCard key={agent.id} s={agent} onOpenCard={open("thread")} onOpenTerminal={terminal} onUnauthorized={onUnauthorized} />;
}

const modeName: Record<ViewMode, string> = { thread: "Thread", terminal: "Terminal", page: "Page" };

/** Thread / Terminal / Page, whichever this session has. */
function ViewSeg({ modes, mode, setMode }: { modes: ViewMode[]; mode: ViewMode; setMode: (m: ViewMode) => void }) {
  if (modes.length < 2) return null;
  return (
    <div className="seg flex-none" role="group" aria-label="View">
      {modes.map((m) => (
        <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)}>
          {modeName[m]}
        </button>
      ))}
    </div>
  );
}
