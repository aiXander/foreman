// Compose what the UI sees from three independent evidence sources: the session journal (hooks),
// ptyd's terminal list (managed processes) and Claude's own registry (liveness, names).
// Missing evidence yields "unknown"; nothing here upgrades a guess to a fact.
import { relative } from "node:path";
import type { ActivityState, Attention, Capabilities, Digest, SessionPage, SessionView, StopInfo, Triage } from "../shared/api";
import type { NativeRow } from "../shared/native";
import { liveness } from "../shared/proc";
import type { TerminalInfo } from "../shared/ptyproto";
import type { JournalState } from "../shared/reducer";
import type { ItemState } from "../shared/work";
import { deliverySummary } from "./delivery-view";
import type { ThreadFacts, ToolStep } from "./transcripts";

/** Daemon-side evidence beyond the journal: the idle worker's reason, the tray, the last Stop. */
export interface ViewExtras {
  workerReason?: string | null;
  unsent?: number;
  stop?: StopInfo | null;
  page?: SessionPage | null;
  /** What Claude's transcript says (title, latest reply, read state); null = not read. */
  thread?: ThreadFacts | null;
  /** `Settings.stale_after_hours`: an unread finished turn older than this drops to idle. */
  staleAfterHours?: number;
}

const DEFAULT_STALE_HOURS = 12;

/** No hook evidence for this long, with no live process to vouch for it, reads as unknown. */
const STALE_MS = 10 * 60_000;

export function sessionView(
  s: JournalState,
  terminals: Map<string, TerminalInfo>,
  native: Map<string, NativeRow>,
  ptydUp: boolean,
  extra: ViewExtras = {},
  now = Date.now(),
): SessionView {
  const row = native.get(s.native_id) ?? null;
  const t = extra.thread ?? null;
  const term = s.terminal_id ? terminals.get(s.terminal_id) ?? null : null;
  const managed = s.mode === "managed";

  let process: SessionView["process"];
  if (managed && term) process = term.state === "live" ? "alive" : "dead";
  else if (managed && ptydUp && s.terminal_id) process = "dead"; // ptyd is up and no longer knows it
  else if (row) process = row.live;
  else if (s.claude_pid) process = liveness(s.claude_pid, s.claude_start);
  else process = "unknown";

  let state: ActivityState = s.state;
  let endReason = s.end_reason;
  if (state !== "dead" && process === "dead") {
    state = "dead";
    endReason ??= term?.exit ? `process exited (${term.exit.signal ?? `code ${term.exit.code}`})` : "process gone";
  } else if (state !== "dead" && process !== "alive" && s.last_event_at && now - Date.parse(s.last_event_at) > STALE_MS) {
    state = "unknown";
  }

  return {
    id: s.session,
    vendor: "claude",
    native_id: s.native_id,
    project: s.project,
    cwd: s.cwd,
    mode: s.mode,
    capabilities: capabilities(s.mode, term),
    name: row?.name ?? null,
    run: s.run,
    terminal_id: s.terminal_id,
    terminal_state: term ? term.state : null,
    model: s.model ?? modelFromArgv(term?.argv),
    state,
    state_since: state === s.state ? s.state_since : null,
    last_event_at: s.last_event_at,
    current_tool: state === "dead" ? null : s.current_tool,
    recent_paths: s.recent_paths,
    tool_calls: s.tool_calls,
    tool_failures: s.tool_failures,
    failure_streak: s.failure_streak,
    subagents_active: state === "dead" ? 0 : s.subagents_active,
    process,
    started_at: s.started_at,
    ended_at: s.ended_at ?? (state === "dead" ? term?.exited_at ?? null : null),
    end_reason: state === "dead" ? endReason : null,
    last_seq: s.last_seq,
    delivery: deliverySummary(s, state, term, extra.workerReason ?? null, now),
    unsent: extra.unsent ?? 0,
    terminal_progress: managed && term?.state === "live" ? term.progress : null,
    stop: managed ? (extra.stop ?? null) : null,
    page: extra.page ?? null,
    ...feedFields({ state, process, items: Object.values(s.work.items), name: row?.name ?? null, t, cwd: s.cwd, subagents: s.subagents_active, staleHours: extra.staleAfterHours, now }),
  };
}

/** SessionStart often omits the model; a managed launch's own argv is the next-best fact. */
function modelFromArgv(argv: string[] | undefined): string | null {
  const i = argv?.indexOf("--model") ?? -1;
  return i >= 0 ? (argv![i + 1] ?? null) : null;
}

function capabilities(mode: "managed" | "observed", term: TerminalInfo | null): Capabilities {
  if (mode === "managed") {
    const live = term?.state === "live";
    return {
      terminal: live,
      cards: true,
      steer: "full",
      label: live ? "Managed · Foreman terminal" : "Managed · terminal no longer running",
    };
  }
  return { terminal: false, cards: true, steer: "busy_only", label: "Observed · external terminal · hook telemetry only" };
}

/** A live Claude process that has no Foreman plugin registration: identity + coarse state only. */
export function registryOnlyView(row: NativeRow, project: string, thread: ThreadFacts | null = null, staleHours?: number, now = Date.now()): SessionView {
  const state: ActivityState = row.live === "dead" ? "dead" : row.status === "busy" ? "working" : row.status === "idle" ? "idle" : "unknown";
  const updated = row.updated_at ? new Date(row.updated_at).toISOString() : null;
  return {
    id: `reg-${row.session_id}`,
    vendor: "claude",
    native_id: row.session_id,
    project,
    cwd: row.cwd,
    mode: "registry_only",
    capabilities: { terminal: false, cards: false, steer: "none", label: "Discovered · Foreman plugin not loaded · registry state only" },
    name: row.name,
    run: null,
    terminal_id: null,
    terminal_state: null,
    model: null,
    state,
    state_since: updated,
    last_event_at: updated,
    current_tool: null,
    recent_paths: [],
    tool_calls: 0,
    tool_failures: 0,
    failure_streak: 0,
    subagents_active: 0,
    process: row.live,
    started_at: row.started_at ? new Date(row.started_at).toISOString() : null,
    ended_at: null,
    end_reason: null,
    last_seq: 0,
    delivery: null,
    unsent: 0,
    terminal_progress: null,
    stop: null,
    page: null,
    ...feedFields({ state, process: row.live, items: [], name: row.name, t: thread, cwd: row.cwd, subagents: 0, staleHours, now }),
  };
}

type FeedFields = Pick<SessionView, "title" | "preview" | "attention" | "attention_reason" | "last_turn_at" | "triage" | "triage_reason" | "digest" | "task" | "doing" | "turn_started_at" | "turn_tools">;

interface FeedInput {
  state: ActivityState;
  process: SessionView["process"];
  items: ItemState[];
  name: string | null;
  t: ThreadFacts | null;
  cwd: string;
  subagents: number;
  staleHours?: number;
  now: number;
}

function feedFields(f: FeedInput): FeedFields {
  const { t } = f;
  const att = attention(f.state, f.process, f.items, t);
  const tri = triage(att, t, (f.staleHours ?? DEFAULT_STALE_HOURS) * 3600_000, f.now);
  const working = tri.triage === "working";
  return {
    title: t?.title ?? f.name,
    preview: t?.preview ?? null,
    last_turn_at: t?.last_turn_at ?? null,
    ...att,
    ...tri,
    digest: t?.digest ?? null,
    task: t?.task ?? null,
    doing: working ? doing(t?.turn?.step ?? null, f.subagents, f.cwd) : null,
    turn_started_at: working ? (t?.turn?.started_at ?? null) : null,
    turn_tools: working ? (t?.turn?.tools ?? 0) : 0,
  };
}

/**
 * The one place the board column is decided (docs/TODO/06_board.md). Built on `attention`, which
 * owns "blocked" (needs_you) and "working"; an unread finished turn splits by its digest into
 * decide (it asks for something) or review, and goes idle once older than the stale window.
 */
function triage(att: { attention: Attention; attention_reason: string | null }, t: ThreadFacts | null, staleMs: number, now: number): { triage: Triage; triage_reason: string | null } {
  if (att.attention === "needs_you") return { triage: "blocked", triage_reason: att.attention_reason };
  if (att.attention === "working") return { triage: "working", triage_reason: null };
  if (att.attention === "quiet") return { triage: "idle", triage_reason: null };
  const age = t?.last_turn_at ? now - Date.parse(t.last_turn_at) : 0;
  if (age > staleMs) return { triage: "idle", triage_reason: `Finished ${ago(age)} ago` };
  const ask = askLine(t?.digest ?? null);
  return ask ? { triage: "decide", triage_reason: ask } : { triage: "review", triage_reason: "Finished, nothing asked" };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Why a digest needs the human, in one line; null = it asks nothing. */
function askLine(d: Digest | null): string | null {
  if (!d) return null;
  const parts = [d.asks.length ? `Asks ${plural(d.asks.length, "thing", "things")}` : null, d.ship.length ? `Wants ${plural(d.ship.length, "command", "commands")} run` : null].filter(Boolean);
  if (parts.length) return parts.join(" · ");
  if (d.outcome === "failed") return "Says it failed";
  if (d.outcome === "question") return "Asks a question";
  return null;
}

function ago(ms: number): string {
  const h = Math.floor(ms / 3600_000);
  return h >= 48 ? `${Math.floor(h / 24)} d` : h >= 1 ? `${h} h` : `${Math.max(1, Math.floor(ms / 60_000))} min`;
}

/** Tool names in plain words; file tools add the path (relative to the session's cwd when inside it). */
const TOOL_WORDS: Record<string, string> = { Grep: "Search", Glob: "Find files", WebFetch: "Read a web page", WebSearch: "Search the web", Agent: "Subagent", Task: "Subagent", TodoWrite: "Update its checklist", AskUserQuestion: "Ask you" };

function doing(step: ToolStep | null, subagents: number, cwd: string): string | null {
  if (subagents > 1) return `${subagents} subagents`;
  if (!step) return subagents === 1 ? "1 subagent" : null;
  const mcp = /^mcp__(.+?)__(.+)$/.exec(step.name);
  const name = mcp ? `${mcp[2]} (${mcp[1]})` : (TOOL_WORDS[step.name] ?? step.name);
  if (!step.path) return name;
  const rel = cwd && step.path.startsWith(`${cwd}/`) ? relative(cwd, step.path) : step.path.split("/").pop()!;
  return `${name} ${rel}`.slice(0, 160);
}

/** The one place attention is decided (feed plan, item 2); every view goes through it. */
function attention(state: ActivityState, process: SessionView["process"], items: ItemState[], t: ThreadFacts | null): { attention: Attention; attention_reason: string | null } {
  const needs = (reason: string) => ({ attention: "needs_you" as const, attention_reason: reason });
  if (state === "waiting_permission") return needs("Permission prompt");
  if (state === "waiting_input") return needs("Waiting for your answer");
  const ask = items.find((it) => it.body.kind === "question" && it.body.policy === "block" && !it.resolved && !it.human.some((h) => h.type === "answer"));
  if (ask) return needs(ask.title);
  const ended = state === "dead" || process === "dead";
  if (t?.open_question && !ended) return needs(t.open_question);
  // A turn that just ended may not be fully written yet: don't call it read (or quiet) until it settles.
  if (state === "working" || (t?.settling && !ended)) return { attention: "working", attention_reason: null };
  if (t?.unread) return { attention: "unread", attention_reason: null };
  return { attention: "quiet", attention_reason: null };
}
