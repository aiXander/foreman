import { useCallback, useEffect, useMemo, useState } from "react";
import { BareTerminal } from "./components/BareTerminal";
import { Board } from "./components/Board";
import { BriefingPanel } from "./components/Briefing";
import { LaunchForm } from "./components/LaunchForm";
import { PinPage } from "./components/PinPage";
import { Rail } from "./components/Rail";
import { SessionPage, type SessionPageMount, type ViewMode } from "./components/SessionPage";
import { markRead, threadMarks } from "./components/Thread";
import { Logo, TopBar } from "./components/TopBar";
import type { SessionView } from "../shared/api";
import { assignHues, type Cleared, boardOrder, clearable, triageOf } from "./board";
import { api, Unauthorized } from "./client";
import { isTyping, lastMoved } from "./format";
import { type Live, useLive } from "./live";
import { href, navigate, useRoute } from "./route";

const FILTER_KEY = "foreman.project";

function loadFilter(): string | null {
  try {
    return localStorage.getItem(FILTER_KEY);
  } catch {
    return null;
  }
}

export function App() {
  const live = useLive();
  const route = useRoute();
  const [forcedSignOut, setForcedSignOut] = useState(false);
  const onUnauthorized = useCallback(() => setForcedSignOut(true), []);
  // The view (thread / terminal / page) belongs to one session: moving to another opens its thread.
  const [view, setView] = useState<{ id: string | null; mode: ViewMode }>({ id: null, mode: "thread" });
  const currentId = route.name === "session" ? route.id : null;
  const mode: ViewMode = view.id === currentId ? view.mode : "thread";
  const setMode = useCallback((m: ViewMode, id?: string) => setView({ id: id ?? currentId, mode: m }), [currentId]);
  /** The board's selected card; kept here so it survives opening a session and coming back. */
  const [sel, setSel] = useState<string | null>(null);

  const [filterRaw, setFilterRaw] = useState<string | null>(loadFilter);
  const setFilter = useCallback((p: string | null) => {
    setFilterRaw(p);
    try {
      if (p) localStorage.setItem(FILTER_KEY, p);
      else localStorage.removeItem(FILTER_KEY);
    } catch {}
  }, []);
  const projects = useMemo(() => {
    const list = [...new Set(live.sessions.map((s) => s.project))].sort();
    assignHues(list);
    return list;
  }, [live.sessions]);
  const filter = filterRaw && projects.includes(filterRaw) ? filterRaw : null;

  // Clear = mark the thread read. The card leaves its column at once; the daemon's next snapshot
  // confirms it, and a failed mark puts it back.
  const [cleared, setCleared] = useState<Cleared>({});
  const list = useMemo(() => boardOrder(filter ? live.sessions.filter((s) => s.project === filter) : live.sessions, cleared), [live.sessions, filter, cleared]);
  const clear = useCallback(
    (targets: SessionView[]) => {
      setCleared((c) => ({ ...c, ...Object.fromEntries(targets.map((s) => [s.id, lastMoved(s)])) }));
      for (const s of targets) {
        api
          .thread(s.id, null, 1)
          .then((r) => (r.last_entry ? markRead(s.id, r.last_entry) : undefined))
          .catch((e) => {
            if (e instanceof Unauthorized) return onUnauthorized();
            setCleared(({ [s.id]: _, ...rest }) => rest);
          });
      }
    },
    [onUnauthorized],
  );

  // Session-view keys (the board has its own): j/k hop along the rail, e reads and moves to the
  // next session that wants you, Esc goes back to the board.
  useEffect(() => {
    if (!currentId) return;
    const go = (s: SessionView | undefined) => (s ? navigate({ name: "session", id: s.id }) : navigate({ name: "overview" }));
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      const at = list.findIndex((s) => s.id === currentId);
      const handled = () => e.preventDefault();
      switch (e.key) {
        case "j":
          handled();
          return go(list[Math.min(at + 1, list.length - 1)]);
        case "k":
          handled();
          return go(list[Math.max(at - 1, 0)]);
        case "g":
          handled();
          return go(list.find((s) => ["blocked", "decide"].includes(triageOf(s, cleared))));
        case "Escape":
          handled();
          setSel(currentId);
          return navigate({ name: "overview" });
        case "e":
        case "u": {
          handled();
          const upto = threadMarks.get(currentId);
          if (e.key === "u") return void markRead(currentId, null).catch(() => {});
          if (upto) void markRead(currentId, upto).catch(() => {});
          return go(list.find((s) => s.id !== currentId && (triageOf(s, cleared) === "blocked" || clearable(triageOf(s, cleared)))));
        }
        case "`":
          handled();
          return setMode(mode === "terminal" ? "thread" : "terminal");
        case "t":
          handled();
          return setMode("terminal");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [list, currentId, mode, setMode, cleared]);

  const openTerminal = useCallback((id: string) => {
    setView({ id, mode: "terminal" });
    navigate({ name: "session", id });
  }, []);

  if (live.status === "unauthorized" || forcedSignOut) return <SignedOut />;

  let main: React.ReactNode;
  if (live.status === "loading") {
    main = (
      <p className="flex items-center gap-2.5 px-8 py-8 text-ink-3">
        <span className="lamp" data-state="starting" />
        Loading sessions…
      </p>
    );
  } else if (route.name === "launch") {
    main = <div className="h-full overflow-y-auto">{<LaunchForm sessions={live.sessions} onUnauthorized={onUnauthorized} />}</div>;
  } else if (route.name === "terminal") {
    const session = live.sessions.find((s) => s.terminal_id === route.id);
    main = <BareTerminal key={route.id} terminalId={route.id} terminal={live.terminals.find((t) => t.terminal_id === route.id)} session={session} />;
  } else if (route.name === "page") {
    main = <PinRoute live={live} pinId={route.id} onOpenSession={(id) => navigate({ name: "session", id })} onOpenTerminal={openTerminal} onUnauthorized={onUnauthorized} />;
  } else if (route.name === "session") {
    const s = live.sessions.find((x) => x.id === route.id);
    main = (
      <div className="flex h-full min-h-0">
        <Rail sessions={s && !list.includes(s) ? [s, ...list] : list} cleared={cleared} active={route.id} />
        <div className="min-w-0 flex-1">
          {s ? (
            <SessionPage key={s.id} s={s} triage={triageOf(s, cleared)} page={pageMount(live, s)} threadRev={live.threadRev[s.id] ?? 0} mode={mode} setMode={setMode} onUnauthorized={onUnauthorized} />
          ) : (
            <Notice text="This session isn't known to Foreman. It may have ended and been read." />
          )}
        </div>
      </div>
    );
  } else if (live.sessions.length === 0) {
    main = <NoSessions />;
  } else if (list.length === 0) {
    main = <Notice text="No sessions in this project." />;
  } else {
    main = <Board sessions={list} cleared={cleared} onClear={clear} sel={sel} setSel={setSel} />;
  }
  // The briefing sits above the board (and its empty states); it covers every project, not the filter.
  if (route.name === "overview" && live.status === "ok") {
    main = (
      <div className="flex h-full flex-col">
        <BriefingPanel state={live.briefing} sessions={live.sessions} onUnauthorized={onUnauthorized} />
        <div className="min-h-0 flex-1">{main}</div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <TopBar sessions={list} all={live.sessions} cleared={cleared} projects={projects} filter={filter} setFilter={setFilter} pins={live.pins} route={route} onUnauthorized={onUnauthorized} />
      {live.status === "offline" ? (
        <div className="flex items-center gap-2.5 border-b border-[rgb(255_194_74/0.25)] bg-warn-bg px-5 py-2 text-[13px] text-[#ffe2a3]">
          <span className="lamp" data-state="waiting_input" />
          {`Lost contact with the Foreman daemon${live.error ? ` (${live.error})` : ""}. Agents keep running; reconnecting.`}
        </div>
      ) : null}
      <main className="min-h-0 flex-1">{main}</main>
    </div>
  );
}

/** #/ with no sessions at all: how to start one. */
function NoSessions() {
  return (
    <div className="enter mx-auto flex max-w-xl flex-col items-start px-6 py-24">
      <Logo size={36} />
      <h1 className="mt-6 text-[22px] font-semibold tracking-tight text-white">No sessions yet</h1>
      <p className="mt-2 text-[14.5px] text-ink-2">
        Claude sessions running on this Mac show up here on their own. To start one Foreman hosts, launch it here or run{" "}
        <code className="rounded bg-panel-2 px-1.5 py-0.5 font-mono text-[13px] text-ink">foreman run claude</code> in a terminal.
      </p>
      <a href={href({ name: "launch" })} className="btn btn-primary mt-6 h-9 px-4 text-[14px]">
        Launch a session
      </a>
    </div>
  );
}

function Notice({ text }: { text: string }) {
  return (
    <div className="enter px-8 py-10">
      <p className="text-[15px] text-ink">{text}</p>
      <a className="btn-link mt-2 inline-block text-[13px]" href="#/">
        Back to the board
      </a>
    </div>
  );
}

/** A session's mounted page, resolved through its pin: tells go to the pin's bound session. */
function pageMount(live: Live, s: SessionView): SessionPageMount | null {
  if (!s.page) return null;
  const pin = live.pins.find((p) => p.pin_id === s.page!.pin_id);
  const agentId = pin ? pin.session : s.id;
  return {
    pin: { ...s.page, cwd: pin?.cwd ?? s.cwd },
    agent: live.sessions.find((x) => x.id === agentId) ?? null,
    rev: live.pageRev[s.page.pin_id] ?? 0,
  };
}

function PinRoute({ live, pinId, onOpenSession, onOpenTerminal, onUnauthorized }: { live: Live; pinId: string; onOpenSession: (id: string) => void; onOpenTerminal: (id: string) => void; onUnauthorized: () => void }) {
  const pin = live.pins.find((p) => p.pin_id === pinId);
  if (!pin) return <Notice text="This page isn't pinned in Foreman." />;
  const agent = live.sessions.find((x) => x.id === pin.session) ?? null;
  return <PinPage key={pin.pin_id} pin={pin} agent={agent} rev={live.pageRev[pin.pin_id] ?? 0} onOpenSession={onOpenSession} onOpenTerminal={onOpenTerminal} onUnauthorized={onUnauthorized} />;
}

function SignedOut() {
  return (
    <div className="flex h-full items-center justify-center px-6">
      <div className="surface enter max-w-md px-8 py-8">
        <Logo size={36} />
        <h1 className="mt-5 text-[20px] font-semibold tracking-tight text-white">Not signed in</h1>
        <p className="mt-2 text-ink-2">
          Run <code className="rounded bg-panel-2 px-1.5 py-0.5 font-mono text-[13px] text-ink">foreman open</code> in a terminal. It opens this page with a
          one-time sign-in link.
        </p>
      </div>
    </div>
  );
}
