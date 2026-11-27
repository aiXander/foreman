// Daemon security (plan §16) and projection behaviour, against a real server on a random port.
// ptyd is intentionally absent: the daemon must still serve and report it as down.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "foreman-daemon-"));
process.env.FOREMAN_HOME = home;
process.env.FOREMAN_CLAUDE_SESSIONS_DIR = join(home, "no-claude-registry");
process.env.FOREMAN_CLAUDE_PROJECTS_DIR = join(home, "claude-projects");

const { Auth, loadOrCreateSecret, COOKIE } = await import("../src/daemon/auth");
const { Projection } = await import("../src/daemon/projection");
const { PtydLink } = await import("../src/daemon/terminals");
const { Hub } = await import("../src/daemon/hub");
const { serve } = await import("../src/daemon/server");
const { Trays } = await import("../src/daemon/trays");
const { StopControl } = await import("../src/daemon/stopper");
const { Pins } = await import("../src/daemon/pins");
const { appendSessionEvents } = await import("../src/shared/store");
const { claimNext, createBatch, settle } = await import("../src/shared/delivery");
const { registerSessionStart } = await import("../src/shared/registration");
const { processStart } = await import("../src/shared/proc");

const port = 20000 + Math.floor(Math.random() * 20000);
const origin = `http://127.0.0.1:${port}`;
const config = { version: 1 as const, bind: "127.0.0.1" as const, port, page_port: port + 1, extra_origins: [], claude_executable: "/usr/bin/true" };
let secret: string;
let server: ReturnType<typeof serve>;
let projection: InstanceType<typeof Projection>;
let hub: InstanceType<typeof Hub>;
let ptyd: InstanceType<typeof PtydLink>;
let trays: InstanceType<typeof Trays>;
let stops: InstanceType<typeof StopControl>;

beforeAll(async () => {
  // The Hub resolves claude from config.json: pin it to a no-op so no test can start a real model run.
  writeFileSync(join(home, "config.json"), JSON.stringify({ claude_executable: "/usr/bin/true" }));
  secret = loadOrCreateSecret();
  const auth = new Auth(secret, config);
  projection = new Projection();
  ptyd = new PtydLink();
  hub = new Hub(projection, ptyd, null, (trays = new Trays()));
  projection.start();
  await ptyd.start();
  hub.start();
  stops = new StopControl(ptyd);
  server = serve({ config, auth, hub, projection, ptyd, trays, stops, pins: new Pins(`http://localhost:${port + 1}`), edits: { take: () => ({ text: null, done: () => {} }) } });
});

afterAll(() => {
  server.stop(true);
  hub.stop();
  ptyd.stop();
  projection.stop();
  rmSync(home, { recursive: true, force: true });
});

const api = (path: string, init: RequestInit = {}) => fetch(`${origin}${path}`, { redirect: "manual", ...init });

async function signIn(): Promise<string> {
  const r = await api("/api/v1/auth/launch-token", { method: "POST", headers: { Authorization: `Bearer ${secret}` } });
  const { url } = (await r.json()) as { url: string };
  const res = await fetch(url, { redirect: "manual" });
  expect(res.status).toBe(303);
  expect(res.headers.get("location")).toBe("/");
  const cookie = res.headers.get("set-cookie")!;
  expect(cookie).toContain("HttpOnly");
  expect(cookie).toContain("SameSite=Strict");
  return cookie.split(";")[0]!;
}

describe("auth", () => {
  test("API refuses anonymous, wrong-bearer and hostile-origin requests", async () => {
    expect((await api("/api/v1/sessions")).status).toBe(401);
    expect((await api("/api/v1/sessions", { headers: { Authorization: "Bearer nope" } })).status).toBe(401);
    expect((await api("/api/v1/sessions", { headers: { Authorization: `Bearer ${secret}`, Origin: "http://evil.example" } })).status).toBe(403);
    expect((await api("/api/v1/sessions", { headers: { Authorization: `Bearer ${secret}` } })).status).toBe(200);
  });

  test("DNS-rebinding Host is refused even for static files", async () => {
    const r = await api("/", { headers: { Host: `evil.example:${port}` } });
    expect(r.status).toBe(403);
  });

  test("launch token is single-use; cookie then works for reads but mutations need the exact Origin", async () => {
    const r = await api("/api/v1/auth/launch-token", { method: "POST", headers: { Authorization: `Bearer ${secret}` } });
    const { url } = (await r.json()) as { url: string };
    expect((await fetch(url, { redirect: "manual" })).status).toBe(303);
    expect((await fetch(url, { redirect: "manual" })).status).toBe(401);

    const cookie = await signIn();
    expect(cookie.startsWith(`${COOKIE}=`)).toBe(true);
    expect((await api("/api/v1/sessions", { headers: { Cookie: cookie } })).status).toBe(200);
    const body = JSON.stringify({ request_id: crypto.randomUUID(), cwd: home });
    const noOrigin = await api("/api/v1/terminals", { method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json" }, body });
    expect(noOrigin.status).toBe(403);
    const hostile = await api("/api/v1/terminals", { method: "POST", headers: { Cookie: cookie, Origin: "http://evil.example", "Content-Type": "application/json" }, body });
    expect(hostile.status).toBe(403);
    // Correct origin passes auth; ptyd is down so the launch itself is refused honestly.
    const ok = await api("/api/v1/terminals", { method: "POST", headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/json" }, body });
    expect(ok.status).toBe(503);
  });

  test("a forged cookie is rejected", async () => {
    const r = await api("/api/v1/sessions", { headers: { Cookie: `${COOKIE}=abc.def` } });
    expect(r.status).toBe(401);
  });

  test("bearer cannot be minted into a launch token by a cookie holder", async () => {
    const cookie = await signIn();
    const r = await api("/api/v1/auth/launch-token", { method: "POST", headers: { Cookie: cookie, Origin: origin } });
    expect(r.status).toBe(403);
  });

  test("terminal WebSocket upgrade requires auth and exact Origin", async () => {
    const tid = crypto.randomUUID();
    const plain = await api(`/api/v1/terminals/${tid}/ws`, { headers: { Upgrade: "websocket", Connection: "Upgrade", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==", "Sec-WebSocket-Version": "13" } });
    expect(plain.status).toBe(401);
    const cookie = await signIn();
    const hostile = await api(`/api/v1/terminals/${tid}/ws`, {
      headers: { Cookie: cookie, Origin: "http://evil.example", Upgrade: "websocket", Connection: "Upgrade", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==", "Sec-WebSocket-Version": "13" },
    });
    expect(hostile.status).toBe(403);
  });
});

describe("projection + stream", () => {
  test("journal appends show up in the session list and on SSE, with replay by cursor", async () => {
    const auth = { Authorization: `Bearer ${secret}` };
    const before = (await (await api("/api/v1/sessions", { headers: auth })).json()) as any;
    expect(before.sessions).toEqual([]);

    const session = crypto.randomUUID();
    const run = crypto.randomUUID();
    appendSessionEvents(session, null, "hook", [{ type: "session.created", payload: { vendor: "claude", native_id: "native-1", project: home, cwd: home } }]);
    appendSessionEvents(session, run, "hook", [
      {
        type: "run.started",
        payload: { target: crypto.randomUUID(), source: "startup", mode: "observed", terminal_id: null, launch_id: null, model: "opus", transcript_path: null, claude_pid: null, claude_start: null },
      },
      { type: "activity", payload: { hook: "PermissionRequest", tool: "Bash", paths: [], notification: null, detail: null, agent_id: null } },
    ]);

    let view: any;
    for (let i = 0; i < 40 && !view; i++) {
      await Bun.sleep(50);
      const r = (await (await api("/api/v1/sessions", { headers: auth })).json()) as any;
      view = r.sessions.find((s: any) => s.id === session);
    }
    expect(view.state).toBe("waiting_permission");
    expect(view.mode).toBe("observed");
    expect(view.capabilities.terminal).toBe(false);

    // SSE replay from the pre-append cursor contains the session event.
    const ctrl = new AbortController();
    const res = await api(`/api/v1/events?after=${before.epoch}:${before.cursor}`, { headers: auth, signal: ctrl.signal });
    const reader = res.body!.getReader();
    let text = "";
    while (!text.includes(session)) text += new TextDecoder().decode((await reader.read()).value);
    ctrl.abort();
    expect(text).toContain(`"type":"session"`);

    // A foreign epoch forces a resync instead of silently missing events.
    const ctrl2 = new AbortController();
    const res2 = await api(`/api/v1/events?after=other:1`, { headers: auth, signal: ctrl2.signal });
    const r2 = res2.body!.getReader();
    let t2 = "";
    while (!t2.includes("resync_required")) t2 += new TextDecoder().decode((await r2.read()).value);
    ctrl2.abort();
  });

  test("the projection rebuilds identically from journals after the cache is deleted", () => {
    const states = JSON.stringify(projection.states());
    const fresh = new Projection(join(home, "rebuild.sqlite"));
    fresh.start();
    expect(JSON.stringify(fresh.states())).toBe(states);
    fresh.stop();
  });
  test("an event from an incompatible journal version stops the fold instead of disappearing", () => {
    const session = crypto.randomUUID();
    appendSessionEvents(session, null, "hook", [{ type: "session.created", payload: { vendor: "claude", native_id: "native-v2", project: home, cwd: home } }]);
    const future = { v: 2, id: crypto.randomUUID(), seq: 2, ts: new Date().toISOString(), session, run: null, source: "hook", type: "run.started", payload: {} };
    const { appendFileSync } = require("node:fs") as typeof import("node:fs");
    appendFileSync(join(home, "sessions", session, "events.jsonl"), JSON.stringify(future) + "\n");
    const p = new Projection(join(home, "versions.sqlite"));
    const errors: string[] = [];
    const orig = console.error;
    console.error = (m: string) => errors.push(m);
    try {
      p.start();
    } finally {
      console.error = orig;
    }
    expect(p.get(session)?.last_seq).toBe(1);
    expect(errors.join("\n")).toContain("failed validation");
    p.stop();
  });

  test("session detail shows each batch's delivery; an uncertain one is retried only by an explicit, origin-checked POST", async () => {
    const reg = registerSessionStart({ session_id: "d-retry", cwd: home, source: "startup" });
    const batch_id = crypto.randomUUID();
    createBatch(reg.session, { batch_id, run: reg.run, kind: "send", actions: [{ type: "note", action_id: crypto.randomUUID(), text: "hello" }] });
    settle(claimNext(reg.session, "post_tool_use")!, "uncertain", "output failed");
    projection.refresh(reg.session);
    hub.recompute();
    const cookie = await signIn();
    const detail = (await (await api(`/api/v1/sessions/${reg.session}`, { headers: { Cookie: cookie } })).json()) as any;
    expect(detail.batches[0]).toMatchObject({ batch_id, status: "uncertain", retryable: true, current_run: true });
    expect(detail.batches[0].warning).toContain("not confirmed");
    expect(detail.session.delivery.held).toMatchObject({ batch_id, reason: "uncertain" });

    const url = `/api/v1/sessions/${reg.session}/batches/${batch_id}/retry`;
    expect((await api(url, { method: "POST", headers: { Cookie: cookie } })).status).toBe(403); // no Origin
    expect((await api(url, { method: "POST", headers: { Cookie: cookie, Origin: origin } })).status).toBe(200);
    expect((await api(url, { method: "POST", headers: { Cookie: cookie, Origin: origin } })).status).toBe(409); // queued now: nothing to retry
    projection.refresh(reg.session);
    const after = (await (await api(`/api/v1/sessions/${reg.session}`, { headers: { Cookie: cookie } })).json()) as any;
    expect(after.batches[0].status).toBe("queued");
    expect(after.session.delivery).toMatchObject({ queued: 1, held: null });
    expect(after.session.delivery.waiting).toContain("idle"); // observed, not working: waits for a hook
  });
});

describe("feed", () => {
  test("a registry-only session gets its title, preview, thread, attention and board triage from Claude's transcript; a read mark clears unread", async () => {
    const { appendFileSync, mkdirSync, unlinkSync, utimesSync, writeFileSync } = require("node:fs") as typeof import("node:fs");
    const auth = { Authorization: `Bearer ${secret}` };
    const sid = crypto.randomUUID();
    const regDir = process.env.FOREMAN_CLAUDE_SESSIONS_DIR!;
    mkdirSync(regDir, { recursive: true });
    const regFile = join(regDir, `${process.pid}.json`);
    const register = (status: string) => writeFileSync(regFile, JSON.stringify({ pid: process.pid, sessionId: sid, cwd: home, name: "reg-name", status, procStart: processStart(process.pid) }));
    register("busy");
    // A print-mode run (Foreman's own digest summariser among them) registers too, as kind "interactive": not a session.
    const sdkSid = crypto.randomUUID();
    writeFileSync(join(regDir, `${process.ppid}.json`), JSON.stringify({ pid: process.ppid, sessionId: sdkSid, cwd: home, kind: "interactive", entrypoint: "sdk-cli", status: "busy", procStart: processStart(process.ppid) }));
    const dir = join(process.env.FOREMAN_CLAUDE_PROJECTS_DIR!, "-some-slug");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${sid}.jsonl`);
    const e = (uuid: string, type: string, rest: object) => JSON.stringify({ uuid, type, timestamp: new Date(Date.now() - 90_000).toISOString(), isSidechain: false, ...rest });
    const lines = [
      e("u1", "user", { promptId: "p1", message: { role: "user", content: "Fix the login bug" } }),
      e("a1", "assistant", { message: { content: [{ type: "thinking", thinking: "hidden" }, { type: "tool_use", id: "t1", name: "Edit", input: { file_path: join(home, "src/login.ts") } }] } }),
      e("r1", "user", { toolUseResult: { big: "x".repeat(600_000) }, message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] } }), // oversize: skipped
      "{ not json",
      e("s1", "assistant", { isSidechain: true, message: { content: [{ type: "text", text: "SUBAGENT TEXT" }] } }),
      e("a2", "assistant", { message: { content: [{ type: "text", text: "## Fixed\nThe **login** bug is gone." }] } }),
      e("m1", "user", { isMeta: true, message: { content: "<system-reminder>meta</system-reminder>" } }),
      e("u2", "user", { promptId: "p2", message: { content: [{ type: "text", text: "Ship it?" }] } }),
      e("a3", "assistant", { message: { content: [{ type: "tool_use", id: "q1", name: "AskUserQuestion", input: { questions: [{ question: "Deploy now?", options: [{ label: "Yes" }, { label: "No" }] }] } }] } }),
      JSON.stringify({ type: "ai-title", aiTitle: "Fix login bug" }),
    ];
    const settle = () => utimesSync(file, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
    writeFileSync(file, lines.slice(0, 3).join("\n") + "\n"); // mid-turn: the Edit has run
    settle();
    const view = async (want: (v: any) => boolean) => {
      for (let i = 0; i < 60; i++) {
        const r = (await (await api("/api/v1/sessions", { headers: auth })).json()) as any;
        const v = r.sessions.find((s: any) => s.id === `reg-${sid}`);
        if (v && want(v)) return v;
        await Bun.sleep(100);
      }
      throw new Error("view never reached the expected state");
    };

    // Working: what it was asked and its latest step (tool name + relative path, never the tool's input).
    const working = await view((v) => v.triage === "working" && v.turn_tools === 1);
    expect(((await (await api("/api/v1/sessions", { headers: auth })).json()) as any).sessions.some((x: any) => x.native_id === sdkSid)).toBe(false);
    expect(working).toMatchObject({ task: "Fix the login bug", doing: "Edit src/login.ts", turn_started_at: expect.any(String), digest: null });

    appendFileSync(file, lines.slice(3).join("\n") + "\n");
    settle();
    register("idle");
    const asking = await view((v) => v.attention === "needs_you");
    expect(asking).toMatchObject({ title: "Fix login bug", attention_reason: "Deploy now?", preview: "Fixed The login bug is gone." });
    expect(asking).toMatchObject({ triage: "blocked", triage_reason: "Deploy now?", task: "Ship it?", doing: null, turn_tools: 0 });

    const thread = (await (await api(`/api/v1/sessions/reg-${sid}/thread`, { headers: auth })).json()) as any;
    expect(thread).toMatchObject({ session: `reg-${sid}`, title: "Fix login bug", available: true, more_before: null, last_entry: "a3", read_upto: null });
    expect(thread.turns).toEqual([
      { id: "u1", at: expect.any(String), prompt: "Fix the login bug", replies: [{ uuid: "a2", at: expect.any(String), text: "## Fixed\nThe **login** bug is gone." }], tools: { count: 1, names: ["Edit"], paths: [join(home, "src/login.ts")] }, open_question: null },
      { id: "u2", at: expect.any(String), prompt: "Ship it?", replies: [], tools: { count: 1, names: ["AskUserQuestion"], paths: [] }, open_question: { question: "Deploy now?", options: ["Yes", "No"] } },
    ]);
    const page = (await (await api(`/api/v1/sessions/reg-${sid}/thread?limit=1`, { headers: auth })).json()) as any;
    expect(page.turns.map((t: any) => t.id)).toEqual(["u2"]);
    const older = (await (await api(`/api/v1/sessions/reg-${sid}/thread?limit=1&before=${page.more_before}`, { headers: auth })).json()) as any;
    expect([older.turns.map((t: any) => t.id), older.more_before]).toEqual([["u1"], null]);

    // The human answers and the turn ends: unread until the read mark reaches the newest entry.
    appendFileSync(file, [e("r2", "user", { toolUseResult: {}, message: { content: [{ type: "tool_result", tool_use_id: "q1" }] } }), e("a4", "assistant", { message: { content: [{ type: "text", text: "Deployed." }] } })].join("\n") + "\n");
    settle();
    const review = await view((v) => v.attention === "unread");
    expect(review).toMatchObject({ preview: "Deployed.", triage: "review", triage_reason: "Finished, nothing asked", digest: { headline: "Deployed.", for_entry: "a4", source: "heuristic" } });

    // A finished turn that asks something and hands over a command: decide.
    const recap = "**The key is rotated.**\n\n## Decisions for you\n- Revoke the old key now?\n\n! make deploy";
    appendFileSync(file, [e("u3", "user", { message: { content: "Rotate the key" } }), e("a5", "assistant", { message: { content: [{ type: "text", text: recap }] } })].join("\n") + "\n");
    settle();
    const decide = await view((v) => v.triage === "decide");
    expect(decide).toMatchObject({ triage_reason: "Asks 1 thing · Wants 1 command run", digest: { asks: ["Revoke the old key now?"], ship: ["make deploy"] } });
    const read = (body: unknown) => api(`/api/v1/sessions/reg-${sid}/read`, { method: "POST", headers: { ...auth, Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    expect((await read({ upto: "a5" })).status).toBe(200);
    expect((await view((v) => v.attention === "quiet")).triage).toBe("idle");

    // Stale: an unread turn older than the settings' window drops to idle with its age.
    const settings = (body?: unknown) =>
      api("/api/v1/settings", body === undefined ? { headers: auth } : { method: "PUT", headers: { ...auth, Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    expect(await (await settings()).json()).toEqual({ model_digests: false, stale_after_hours: 12, briefing: "auto", briefing_min_minutes: 5, briefing_model: "opus" });
    expect((await settings({ stale_after_hours: 0 })).status).toBe(400);
    expect((await read({ upto: null })).status).toBe(200);
    expect(await (await settings({ stale_after_hours: 0.01 })).json()).toMatchObject({ model_digests: false, stale_after_hours: 0.01 });
    expect((await view((v) => v.triage === "idle")).triage_reason).toMatch(/^Finished \d+ min ago$/);
    expect((await settings({ stale_after_hours: 12 })).status).toBe(200);
    await view((v) => v.triage === "decide");

    // Ended while unread: the row stays until read, then drops out.
    unlinkSync(regFile);
    unlinkSync(join(regDir, `${process.ppid}.json`));
    expect((await view((v) => v.state === "dead")).attention).toBe("unread");
    expect((await read({ upto: "a5" })).status).toBe(200);
    const after = (await (await api("/api/v1/sessions", { headers: auth })).json()) as any;
    expect(after.sessions.some((s: any) => s.id === `reg-${sid}`)).toBe(false);
  }, 20_000); // two registry polls (2 s each)
});
