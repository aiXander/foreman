// Owns the current SessionView set and the SSE event log. Any evidence change (journal fold,
// ptyd terminal push, registry poll, staleness tick) recomputes views; only real diffs are
// streamed. Claude's transcripts are tailed on their own tick (transcripts.ts): a thread change
// recomputes the views and streams `thread`. SSE ids are `<epoch>:<cursor>`; a reconnect inside the retained window replays,
// anything else gets `resync_required` and refetches the snapshot.
import type { PinView, SessionView, Settings, StreamEvent, ThreadResponse } from "../shared/api";
import { loadSettings, resolveClaude, saveSettings } from "../shared/config";
import { readNativeRegistry, type NativeRow } from "../shared/native";
import { projectRoot } from "../shared/project";
import type { IdleWorker } from "./idle-worker";
import type { Pins } from "./pins";
import type { Projection } from "./projection";
import { ReadMarks } from "./reads";
import type { StopControl } from "./stopper";
import type { Trays } from "./trays";
import type { PtydLink } from "./terminals";
import { Transcripts, type ThreadFacts } from "./transcripts";
import { Summarizer } from "./summarizer";
import { Briefer } from "./briefer";
import { registryOnlyView, sessionView } from "./view";

const RING = 1000;
const REGISTRY_POLL_MS = 2000;
const TICK_MS = 30_000;
const TRANSCRIPT_MS = 1000;

export class Hub {
  readonly epoch = crypto.randomUUID();
  private cursor = 0;
  private ring: { cursor: number; event: StreamEvent }[] = [];
  private subscribers = new Set<(cursor: number, e: StreamEvent) => void>();
  private views = new Map<string, SessionView>();
  private viewJson = new Map<string, string>();
  private native = new Map<string, NativeRow>();
  private pinViews: PinView[] = [];
  private pinJson = "[]";
  private timers: ReturnType<typeof setInterval>[] = [];
  private recomputeQueued = false;
  private transcripts = new Transcripts();
  private reads = new ReadMarks();
  /** Registry-only sessions seen alive: one that ends with its latest reply unread stays listed until read. */
  private seenAlive = new Map<string, NativeRow>();
  /** Some thread was still settling at the last recompute: re-evaluate on the next tick. */
  private settling = false;
  private settingsNow: Settings = loadSettings();
  private summarizer = new Summarizer(() => resolveClaude(), () => this.recompute());
  /** The F1 briefer: woken on every recompute and when a browser connects; it decides itself whether to run. */
  readonly briefer = new Briefer(
    () => resolveClaude(),
    {
      views: () => [...this.views.values()],
      reply: (v) => this.transcripts.facts(v.native_id, null)?.reply?.text ?? null,
      settings: () => this.settingsNow,
      connected: () => this.subscribers.size,
    },
    (briefing) => this.publish({ type: "briefing", briefing }),
  );

  constructor(
    private projection: Projection,
    private ptyd: PtydLink,
    private worker: IdleWorker | null = null,
    private trays: Trays | null = null,
    private stops: StopControl | null = null,
    private pins: Pins | null = null,
  ) {}

  start(): void {
    this.pollRegistry();
    this.recompute();
    this.projection.onChange(() => this.recompute());
    this.pins?.rewatch();
    this.pins?.onPageChange((pin_id) => this.publish({ type: "page", pin_id }));
    this.ptyd.onChange((t) => {
      if (t) this.publish({ type: "terminal", terminal: t });
      this.recompute();
    });
    // Worker reason changes can fire from inside recompute (via poke): coalesce, don't re-enter.
    this.worker?.onChange(() => {
      if (this.recomputeQueued) return;
      this.recomputeQueued = true;
      queueMicrotask(() => {
        this.recomputeQueued = false;
        this.recompute();
      });
    });
    this.timers.push(setInterval(() => this.pollRegistry(true), REGISTRY_POLL_MS));
    this.timers.push(setInterval(() => this.recompute(), TICK_MS));
    this.tailTranscripts();
    this.timers.push(setInterval(() => this.tailTranscripts(), TRANSCRIPT_MS));
  }

  stop(): void {
    for (const t of this.timers) clearInterval(t);
  }

  snapshot(): { epoch: string; cursor: number; sessions: SessionView[]; pins: PinView[] } {
    return { epoch: this.epoch, cursor: this.cursor, sessions: [...this.views.values()], pins: this.pinViews };
  }

  view(id: string): SessionView | null {
    return this.views.get(id) ?? null;
  }

  /** The thread route's body; null = no such session. Content is read from Claude's file, never stored. */
  thread(id: string, before: string | null, limit: number): ThreadResponse | null {
    const v = this.views.get(id);
    if (!v) return null;
    return { session: id, ...this.transcripts.thread(v.native_id, before, limit, this.marks().get(v.native_id) ?? null) };
  }

  /** Set the human's read mark (null = unread again); false = no such session. */
  markRead(id: string, upto: string | null): boolean {
    const v = this.views.get(id);
    if (!v) return false;
    this.reads.set(v.native_id, upto);
    this.recompute();
    return true;
  }

  settings(): Settings {
    return this.settingsNow;
  }

  /** Validate and persist a settings patch (throws TypeError on a bad value); views follow at once. */
  updateSettings(patch: Record<string, unknown>): Settings {
    this.settingsNow = saveSettings(patch);
    this.recompute();
    return this.settingsNow;
  }

  /** Tail the transcripts of live sessions (and of ended ones still unread); stream what changed. */
  private tailTranscripts(): void {
    const want = new Set<string>();
    for (const v of this.views.values()) if ((v.process !== "dead" && v.state !== "dead") || v.attention === "unread") want.add(v.native_id);
    for (const r of this.native.values()) if (r.live === "alive") want.add(r.session_id);
    let changed: string[];
    try {
      changed = this.transcripts.sync(want);
    } catch {
      return; // transcripts are best-effort evidence; the next tick retries
    }
    if (this.settingsNow.model_digests) void this.summarizer.tick();
    if (!changed.length && !this.settling) return;
    this.recompute();
    const ids = new Set(changed);
    for (const v of this.views.values()) if (ids.has(v.native_id)) this.publish({ type: "thread", id: v.id });
  }

  private marks(): Map<string, string | null> {
    try {
      return this.reads.all();
    } catch {
      return new Map(); // unreadable UI journal: everything reads as unread rather than hiding sessions
    }
  }

  private pollRegistry(recompute = false): void {
    let rows: NativeRow[] = [];
    try {
      rows = readNativeRegistry();
    } catch {
      return; // registry unreadable: keep last known rows rather than declaring everything dead
    }
    // Print-mode / SDK runs (our own digest summariser among them) register too, as kind "interactive":
    // only their entrypoint tells them apart, and they are not sessions a human steers.
    const next = new Map(rows.filter((r) => !r.entrypoint?.startsWith("sdk")).map((r) => [r.session_id, r]));
    const changed = JSON.stringify([...next]) !== JSON.stringify([...this.native]);
    this.native = next;
    if (recompute && changed) this.recompute();
  }

  recompute(): void {
    const states = this.projection.states();
    const next = new Map<string, SessionView>();
    const known = new Set<string>();
    let unsent = new Map<string, number>();
    try {
      unsent = this.trays?.unsent(states) ?? unsent;
    } catch (e) {
      console.error(`trays unreadable: ${(e as Error).message}`); // badges only; never block the views
    }
    try {
      // A new foreman_page call (page.set) binds its pin here, before the views read it.
      this.pins?.sync(states);
    } catch (e) {
      console.error(`pins unreadable: ${(e as Error).message}`);
    }
    const marks = this.marks();
    let settling = false;
    const model = this.settingsNow.model_digests;
    const thread = (nativeId: string): ThreadFacts | null => {
      const t = this.transcripts.facts(nativeId, marks.get(nativeId) ?? null);
      if (t?.settling) settling = true;
      // Until (or unless) the model digest arrives, the heuristic one is served.
      const better = model && t?.digest ? this.summarizer.get(t.digest.for_entry) : null;
      return better && t ? { ...t, digest: better } : t;
    };
    const stale = this.settingsNow.stale_after_hours;
    for (const s of states) {
      known.add(s.native_id);
      const extra = {
        workerReason: this.worker?.reason(s.session) ?? null,
        unsent: unsent.get(s.session) ?? 0,
        stop: this.stops?.view(s.session) ?? null,
        page: this.safePins((p) => p.sessionPage(s), null),
        thread: thread(s.native_id),
        staleAfterHours: stale,
      };
      next.set(s.session, sessionView(s, this.ptyd.terminals, this.native, this.ptyd.up, extra));
    }
    for (const v of this.registryViews(known, thread, stale)) next.set(v.id, v);
    this.settling = settling;
    if (model) this.wantDigests(next.values());
    for (const [id, v] of next) {
      const json = JSON.stringify(v);
      if (this.viewJson.get(id) === json) continue;
      this.viewJson.set(id, json);
      this.publish({ type: "session", session: v });
    }
    for (const id of this.views.keys()) {
      if (next.has(id)) continue;
      this.viewJson.delete(id);
      this.publish({ type: "session_removed", id });
    }
    this.views = next;
    const pins = this.safePins((p) => p.views(), this.pinViews);
    const pinJson = JSON.stringify(pins);
    if (pinJson !== this.pinJson) {
      this.pinJson = pinJson;
      this.pinViews = pins;
      this.publish({ type: "pins", pins });
    }
    void this.ptyd.syncBindings(states);
    this.worker?.poke();
    void this.briefer.observe();
  }

  /**
   * Live sessions with no Foreman registration. A leftover registry file is not a session: only rows
   * seen alive are listed, and an ended one only while its latest reply is unread (feed plan, item 5).
   */
  private registryViews(known: Set<string>, thread: (nativeId: string) => ThreadFacts | null, staleHours: number): SessionView[] {
    const out: SessionView[] = [];
    for (const row of this.native.values()) if (row.live === "alive") this.seenAlive.set(row.session_id, row);
    for (const [id, last] of this.seenAlive) {
      const cur = this.native.get(id);
      const row: NativeRow = cur && cur.live !== "dead" ? cur : { ...last, live: "dead" };
      const t = thread(id);
      if (known.has(id) || (row.live !== "alive" && !t?.unread)) this.seenAlive.delete(id);
      else out.push(registryOnlyView(row, projectRoot(row.cwd), t, staleHours));
    }
    return out;
  }

  /** Queue a model digest for each fresh finished turn (decide/review): read or stale turns never spend usage. */
  private wantDigests(views: Iterable<SessionView>): void {
    for (const v of views) {
      if ((v.triage !== "decide" && v.triage !== "review") || v.digest?.source !== "heuristic") continue;
      const reply = this.transcripts.facts(v.native_id, null)?.reply;
      if (reply?.uuid === v.digest.for_entry) this.summarizer.want(v.native_id, reply.uuid, reply.text);
    }
  }

  /** Pins are UI furniture: an unreadable pin file must never block the session views. */
  private safePins<T>(f: (p: Pins) => T, fallback: T): T {
    if (!this.pins) return fallback;
    try {
      return f(this.pins);
    } catch {
      return fallback;
    }
  }

  private publish(event: StreamEvent): void {
    const cursor = ++this.cursor;
    this.ring.push({ cursor, event });
    if (this.ring.length > RING) this.ring.splice(0, this.ring.length - RING);
    for (const s of this.subscribers) s(cursor, event);
  }

  /** Subscribe from a Last-Event-ID. Returns the replay (or null = resync needed) and an unsubscribe. */
  subscribe(lastEventId: string | null, cb: (cursor: number, e: StreamEvent) => void): { replay: { cursor: number; event: StreamEvent }[] | null; close: () => void } {
    let replay: { cursor: number; event: StreamEvent }[] | null = [];
    if (lastEventId) {
      const [epoch, c] = lastEventId.split(":");
      const after = Number(c);
      const oldest = this.ring[0]?.cursor ?? this.cursor + 1;
      if (epoch !== this.epoch || !Number.isInteger(after) || after > this.cursor || after < oldest - 1) replay = null;
      else replay = this.ring.filter((r) => r.cursor > after);
    }
    this.subscribers.add(cb);
    // A browser arriving may be what an automatic briefing was waiting for.
    queueMicrotask(() => void this.briefer.observe());
    return { replay, close: () => this.subscribers.delete(cb) };
  }
}
