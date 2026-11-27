// Daemon ⇄ browser contract (REST under /api/v1, SSE, terminal WebSocket). The UI imports
// these types directly; the daemon is the only producer.
import type { BatchAction } from "./protocol";
import type { Progress, TerminalInfo } from "./ptyproto";
import type { BriefState, HandoverState, ItemState, ProgressState } from "./work";

export type ActivityState =
  | "starting" // SessionStart seen, no turn yet
  | "working" // prompt submitted / tool running
  | "waiting_permission" // native permission dialog (blocking)
  | "waiting_input" // native question / elicitation / picker
  | "finishing" // Stop seen; input readiness not confirmed
  | "idle" // Claude reported idle at its prompt (idle_prompt notification)
  | "dead" // process/run ended
  | "unknown"; // missing or stale evidence

export type SessionMode = "managed" | "observed" | "registry_only";

export interface Capabilities {
  /** Foreman owns a live PTY for it (one click to terminal). */
  terminal: boolean;
  /** Plugin hooks report activity (cards). */
  cards: boolean;
  /** How human steering can reach it once phase 2 lands. */
  steer: "none" | "busy_only" | "full";
  /** One-line honest label shown on the card. */
  label: string;
}

export interface SessionView {
  /** Foreman session UUID, or `reg-<native id>` for registry-only discoveries. */
  id: string;
  vendor: "claude";
  native_id: string;
  project: string;
  cwd: string;
  mode: SessionMode;
  capabilities: Capabilities;
  /** Claude's own session name from its registry, a display/address hint only. */
  name: string | null;
  run: string | null;
  terminal_id: string | null;
  terminal_state: "live" | "exited" | null;
  model: string | null;
  state: ActivityState;
  state_since: string | null;
  last_event_at: string | null;
  current_tool: string | null;
  recent_paths: string[];
  tool_calls: number;
  tool_failures: number;
  /** Consecutive failed tool calls; 3+ shows a factual warning (no inferred task failure). */
  failure_streak: number;
  subagents_active: number;
  process: "alive" | "dead" | "unknown";
  started_at: string | null;
  ended_at: string | null;
  end_reason: string | null;
  last_seq: number;
  /** Human batches in flight for this session; null when nothing is queued, stuck or unseen. */
  delivery: DeliverySummary | null;
  /** Actions staged in the send tray and not sent yet (the unsent badge). */
  unsent: number;
  /** The managed terminal's own busy/idle report (OSC 9;4); null without a live terminal. */
  terminal_progress: Progress | null;
  /** The last Stop (one ESC) on this session's terminal, until its next turn starts. */
  stop: StopInfo | null;
  /** The page this session mounted (foreman_page), with the pin that serves it; null = none. */
  page: SessionPage | null;
  /** Human title: Claude's own generated transcript title, else its registry name; null = none known. */
  title: string | null;
  /** The first ~200 characters of the latest reply, as plain text on one line; null = no transcript read. */
  preview: string | null;
  /** Where this session sits in the inbox (docs/TODO/03_feed.md). */
  attention: Attention;
  /** Why it needs the human, in one plain line ("Permission prompt", the open question's text); else null. */
  attention_reason: string | null;
  /** When the latest transcript entry of the latest turn was written; null = no transcript read. */
  last_turn_at: string | null;
  /** Which board column this session belongs in (docs/TODO/06_board.md). The board uses this, not `attention`. */
  triage: Triage;
  /** One plain line saying why it is in that column ("Permission prompt", "Asks 2 things", "Finished, nothing asked"). */
  triage_reason: string | null;
  /** What the latest finished turn amounts to, so the human need not read it; null = no finished turn read yet. */
  digest: Digest | null;
  /** The human's latest prompt squeezed to one line (≤ 160 chars): what this session was asked to do. */
  task: string | null;
  /** While working: the latest tool step in plain words ("Edit src/daemon/hub.ts", "Bash", "3 subagents"); else null. */
  doing: string | null;
  /** While working: when the current turn started and how many tool calls it has made so far. */
  turn_started_at: string | null;
  turn_tools: number;
}

/**
 * Board columns, most urgent first:
 * - `blocked`: the agent has stopped and cannot continue without the human (permission dialog,
 *   unanswered question, a blocking foreman_ask).
 * - `decide`: the turn ended and its reply asks the human for something (a question, a choice, a
 *   go-ahead, a command to run). Unread.
 * - `review`: the turn ended, nothing is asked, the human hasn't looked yet. Clearable in bulk.
 * - `working`: mid-turn.
 * - `idle`: read, or finished so long ago that it no longer deserves attention (stale).
 */
export type Triage = "blocked" | "decide" | "review" | "working" | "idle";

/** A finished turn boiled down. Derived from the transcript's final reply; every string is plain text. */
export interface Digest {
  /** The outcome in one sentence (≤ 200 chars). */
  headline: string;
  outcome: "done" | "partial" | "failed" | "question" | "unknown";
  /** What the agent explicitly wants from the human, one short line each (≤ 4 × 160 chars). */
  asks: string[];
  /** Commands or steps the human must run themselves: deploys, migrations, pushes (≤ 3 × 200 chars). */
  ship: string[];
  /** Things worth knowing that need no action: a risk, a security note, a surprise (≤ 3 × 160 chars). */
  notes: string[];
  /** `heuristic`: extracted by rules from the reply. `model`: summarised by a small model (opt-in). */
  source: "heuristic" | "model";
  /** uuid of the transcript entry this digest describes. */
  for_entry: string;
}

/** `GET/PUT /api/v1/settings` — daemon settings the UI may change. */
export interface Settings {
  /** Summarise finished turns with a small Claude model instead of rules. Off by default: it spends usage. */
  model_digests: boolean;
  /** Hours after which an unread finished turn stops asking for attention and drops to `idle`. */
  stale_after_hours: number;
  /** The briefer (docs/TODO/07_foreman_agent.md, F1): `auto` refreshes as the sessions that need the human change, `manual` only on "Brief me". */
  briefing: "off" | "manual" | "auto";
  /** Floor between automatic briefings, in minutes. */
  briefing_min_minutes: number;
  /** The Claude model alias the briefer runs on (`claude -p --model …`). */
  briefing_model: string;
}

/** One thing the briefer says needs the human, in priority order. Every string is plain text. */
export interface BriefingItem {
  /** SessionView id (validated against the sessions it was shown). */
  session: string;
  kind: "blocked" | "decide" | "review" | "fyi";
  /** 1 = first. */
  priority: number;
  title: string;
  /** The question or decision restated in a line or two, standalone. */
  ask: string;
  /** What the briefer would answer, phrased as the reply to send. */
  recommendation: string;
  why: string;
  confidence: "low" | "med" | "high";
  reversible: boolean;
}

/** The briefer's latest note (strict JSON from an isolated `claude -p`, validated and clipped). */
export interface Briefing {
  generated_at: string;
  model: string;
  /** One sentence on the state of the team. */
  headline: string;
  items: BriefingItem[];
  /** Finished, nothing needed. */
  done: { session: string; line: string }[];
  stuck: { session: string; line: string }[];
  /** How many sessions it judged safe to ignore. */
  ignore: number;
  /** The sessions that needed the human when it was written (`id:triage:digest entry`), for staleness. */
  basis: string[];
  /** How long the run took and how large its snapshot was. */
  ms: number;
  snapshot_chars: number;
}

/** `GET /api/v1/briefing`, and the SSE `briefing` event. */
export interface BriefingState {
  /** `Settings.briefing`, so the panel can show itself off. */
  mode: Settings["briefing"];
  briefing: Briefing | null;
  /** A briefing run is in flight. */
  running: boolean;
  /** Why the latest run failed (the previous briefing is kept); null after a success. */
  error: string | null;
  /** Sessions in the briefing whose state moved on since it was written. */
  moved: string[];
  /** The set of sessions needing the human differs from the briefing's basis. */
  stale: boolean;
  /** Recent ask-box exchanges, oldest first (daemon memory only). */
  qa: { question: string; answer: string; at: string }[];
  /** An ask is in flight. */
  asking: boolean;
}

/** `POST /api/v1/briefing/ask`. */
export interface BriefingAskRequest {
  question: string;
}

/**
 * Inbox order: `needs_you` (a native dialog, an open blocking question, an unanswered
 * AskUserQuestion) → `unread` (idle or ended, latest reply newer than the human's read mark) →
 * `working` → `quiet` (idle and read, or nothing to read).
 */
export type Attention = "needs_you" | "unread" | "working" | "quiet";

/** One human prompt and everything the agent did until the next one, read from Claude's transcript. */
export interface ThreadTurn {
  /** Stable id: the uuid of the turn's first transcript entry. Also the paging cursor. */
  id: string;
  at: string | null;
  /** The human's prompt; null for a leading turn with no prompt (e.g. a resumed session). */
  prompt: string | null;
  /** The agent's text messages in order (Markdown). The last one is the turn-end reply. */
  replies: { uuid: string; at: string | null; text: string }[];
  /** Tool use in this turn, summarised: never bodies or results. */
  tools: { count: number; names: string[]; paths: string[] };
  /** An AskUserQuestion still unanswered at the end of this turn; null otherwise. */
  open_question: { question: string; options: string[] } | null;
}

/** `GET /sessions/:id/thread?before=<turn id>&limit=<n>` — content comes from Claude's files at request time; Foreman stores none of it. */
export interface ThreadResponse {
  session: string;
  title: string | null;
  /** Oldest first. */
  turns: ThreadTurn[];
  /** Pass as `before` to load older turns; null = this is the start. */
  more_before: string | null;
  /** uuid of the newest transcript entry in the thread; send it to mark the thread read. */
  last_entry: string | null;
  /** The human's read mark (a `last_entry` value); null = never read. */
  read_upto: string | null;
  /** False when no transcript could be found or read for this session. */
  available: boolean;
}

/** `POST /sessions/:id/read` — `upto: null` marks the thread unread again. */
export interface ReadRequest {
  upto: string | null;
}

export interface SessionPage {
  pin_id: string;
  path: string;
  title: string;
  /** The frame URL on the page origin (carries the pin's capability token). */
  url: string;
  /** What the page may save itself, relative to its folder ("data.json", "inbox/"); [] = read-only. */
  writable: string[];
}

/**
 * A page pin (plan 01_pages item 5): outlives its session, listed in the sidebar. `session` is the
 * session whose latest foreman_page call named this file; tells go only to it.
 */
export interface PinView {
  pin_id: string;
  path: string;
  title: string;
  url: string;
  session: string | null;
  /** Where "Start agent" launches: the bound session's cwd when it bound, else the page's folder. */
  cwd: string;
  /** What the page may save itself; Start agent re-declares it. */
  writable: string[];
  bound_at: string;
}

export interface TellRequest {
  /** Idempotency key; becomes the batch id (and its single note action's id). */
  batch_id: string;
  pin_id: string;
  text: string;
  /** Optional structured context from the page, sent as compact JSON. */
  context?: unknown;
}

export interface StopInfo {
  at: string;
  /** Claude put the interrupted prompt back in the input box; it blocks idle delivery until cleared. */
  draft: boolean;
}

/** Batch status as shown: `orphaned` = claimed by a process that died before settling (uncertain). */
export type BatchStatusView = "queued" | "attempting" | "orphaned" | "uncertain" | "transport_sent" | "seen" | "acted" | "cancelled";

export interface DeliverySummary {
  /** Current-run batches not yet handed over (including ones parked behind a Pause). */
  queued: number;
  /** Why queued work hasn't gone out, in plain words; null when nothing waits. */
  waiting: string | null;
  /** A head batch holding the queue: in flight, unconfirmed, orphaned, or parked by a Pause. */
  held: { batch_id: string; reason: "attempting" | "uncertain" | "orphaned" | "paused"; since: string; detail: string | null } | null;
  /** Sent batches the model hasn't marked seen for 2+ minutes (quiet warning; Retry offered). */
  unseen: number;
  /** Batches sent to an earlier run that never went out: they need a retarget or cancel. */
  old_run: number;
}

export interface BatchView {
  batch_id: string;
  kind: "send" | "pause";
  /** `page`: a tell from the session's page (no tray). */
  via: "page" | null;
  /** The page-edit diff frozen at the top of `text` (P2b), or null. */
  edits: string | null;
  run: string;
  current_run: boolean;
  status: BatchStatusView;
  created_at: string;
  /** The exact frozen text the agent receives. */
  text: string;
  actions: { action_id: string; type: string; item_id: string | null; acted: { outcome: string; note: string | null } | null }[];
  attempts: { attempt_id: string; route: "post_tool_use" | "stop" | "idle_submit"; claimed_at: string; outcome: string | null; detail: string | null; settled_at: string | null }[];
  corroborated_at: string | null;
  seen_at: string | null;
  cancelled: { reason: string; by: "human" | "auto"; at: string } | null;
  /** The human may Retry: uncertain, orphaned, or sent and unseen for 2+ minutes. May duplicate. */
  retryable: boolean;
  /** One quiet factual line (why it is stuck / unseen); null when all is well. */
  warning: string | null;
}

export interface ActivityEntry {
  seq: number;
  ts: string;
  type: string;
  hook: string | null;
  tool: string | null;
  paths: string[];
  detail: string | null;
}

export interface SessionsResponse {
  epoch: string;
  cursor: number;
  sessions: SessionView[];
  terminals: TerminalInfo[];
  pins: PinView[];
  /** Origin of the page listener (the frame-src the UI may embed). */
  page_origin: string;
}

export interface SessionDetailResponse {
  session: SessionView;
  activity: ActivityEntry[];
  /** Newest first. */
  batches: BatchView[];
  work: WorkView;
  tray: TrayView;
}

/** What the agent declared (brief, progress, items, handover), as folded from the journal. */
export interface WorkView {
  brief: BriefState | null;
  progress: ProgressState | null;
  /** In the order the agent first posted them. `actionable` = needs the human (plan §8.3). */
  items: (ItemState & { actionable: boolean })[];
  handover: HandoverState | null;
}

/** Staged actions only: Pause bypasses the tray. */
export type TrayAction = Exclude<BatchAction, { type: "pause" }>;

/** A session's send tray (plan §9.1): staged actions, persisted, sent only by an explicit Send. */
export interface TrayView {
  revision: number;
  /** The id this tray will be sent as (the HTTP idempotency key); null while empty. */
  batch_id: string | null;
  actions: { action: TrayAction; label: string; conflict: string | null }[];
  /** Exactly the text `batch.created` will freeze (null while empty). */
  preview: string | null;
  preview_bytes: number;
  /** Why Send would be refused right now (conflicts, no live run); null = sendable. */
  blocked: string | null;
}

export interface TrayPutRequest {
  expected_revision: number;
  actions: TrayAction[];
}

export interface SendRequest {
  batch_id: string;
  tray_revision: number;
}

export interface LaunchOptions {
  models: string[];
  efforts: string[];
  claude_version: string | null;
}

export interface LaunchRequest {
  request_id: string;
  cwd: string;
  model?: string;
  effort?: string;
  prompt?: string;
}

export interface LaunchResponse {
  terminal_id: string;
}

/** `POST /pins/:pin/agent`: Start agent / Fresh agent (P2a). */
export interface PinAgentResponse {
  terminal_id: string;
  /**
   * The agent bound before: `ended` (its managed terminal was told to quit), `not_managed` (an
   * observed session Foreman can't end; it keeps running, unbound once the new one mounts), `none`.
   */
  previous: "ended" | "not_managed" | "none";
}

/** SSE `data` payloads; the SSE `id` is `<epoch>:<cursor>`. */
export type StreamEvent =
  | { type: "session"; session: SessionView }
  | { type: "session_removed"; id: string }
  | { type: "terminal"; terminal: TerminalInfo }
  /** The whole pin list, whenever it changes. */
  | { type: "pins"; pins: PinView[] }
  /** A file in a pinned page's folder changed (debounced): the host reloads that frame. */
  | { type: "page"; pin_id: string }
  /** This session's thread has new transcript content: an open thread refetches. */
  | { type: "thread"; id: string }
  /** The briefer's state changed (a run started or ended, a new briefing, staleness, an answer). */
  | { type: "briefing"; briefing: BriefingState }
  | { type: "resync_required"; epoch: string };

/** Browser ⇄ daemon terminal WebSocket frames (JSON text). */
export type WsClientFrame =
  | { t: "input"; data: string }
  | { t: "resize"; cols: number; rows: number }
  | { t: "control"; action: "acquire" | "release" | "takeover" };

export type WsServerFrame =
  | { t: "hello"; viewer_id: string; terminal: TerminalInfo }
  | { t: "snapshot_begin"; stream_epoch: string; seq: number; cols: number; rows: number }
  | { t: "snapshot_chunk"; data_b64: string }
  | { t: "snapshot_end"; seq: number }
  | { t: "output"; stream_epoch: string; seq: number; data_b64: string }
  | { t: "resize"; seq: number; cols: number; rows: number }
  | { t: "exit"; code: number | null; signal: string | null }
  | { t: "control"; writer: string | null }
  | { t: "error"; code: string; message: string };
