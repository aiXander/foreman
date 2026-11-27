// One isolated `claude -p` run over untrusted text: the shared core of the digest summariser
// (summarizer.ts) and the briefer (briefer.ts). The text it reads was written by other agents and
// may carry injected instructions, so the run cannot act: no tools, no MCP, no plugins/skills/hooks/
// CLAUDE.md (--safe-mode), no slash commands, no session saved, an allowlisted environment, a neutral
// empty cwd under ~/.foreman/cache/, the text on stdin only (never argv) and a hard kill timer.
// `--bare` is not used: it skips keychain reads and breaks OAuth.
import { join } from "node:path";
import { ensureDir, paths } from "../shared/paths";

/** Only what a print-mode Claude needs to find its auth and binary; nothing from a parent agent or Foreman. */
const ENV_ALLOW = /^(HOME|USER|LOGNAME|PATH|SHELL|TMPDIR|LANG|LC_[A-Z]+|ANTHROPIC_API_KEY|ANTHROPIC_BASE_URL|CLAUDE_CONFIG_DIR|HTTPS?_PROXY|NO_PROXY|NODE_EXTRA_CA_CERTS)$/;
/** A model alias or id as `--model` takes it; never anything that could read as a flag. */
const MODEL_RE = /^[a-z0-9][a-z0-9.\-[\]]{0,63}$/i;

export interface IsolatedRun {
  claude: string;
  model: string;
  system: string;
  stdin: string;
  /** Folder name under cache/ used as the run's empty cwd. */
  cwd: string;
  timeoutMs: number;
  maxOut: number;
}

export type IsolatedResult = { ok: true; text: string; ms: number } | { ok: false; reason: string };

/** Run once; `text` is the model's answer (the `result` of `--output-format json`). Never throws. */
export async function runIsolated(r: IsolatedRun): Promise<IsolatedResult> {
  if (!MODEL_RE.test(r.model)) return { ok: false, reason: "invalid model name" };
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && ENV_ALLOW.test(k)) env[k] = v;
  const argv = [r.claude, "-p", "--model", r.model, "--output-format", "json", "--tools", "", "--strict-mcp-config", "--safe-mode", "--disable-slash-commands", "--no-session-persistence", "--system-prompt", r.system];
  const t0 = Date.now();
  let proc: ReturnType<typeof Bun.spawn>;
  try {
    proc = Bun.spawn(argv, { cwd: ensureDir(join(paths.cache(), r.cwd)), env, stdin: new TextEncoder().encode(r.stdin), stdout: "pipe", stderr: "ignore" });
  } catch (e) {
    return { ok: false, reason: `could not start claude (${(e as Error).message})` };
  }
  let kill: ReturnType<typeof setTimeout> | undefined;
  // The timer wins even if a grandchild still holds stdout open.
  const timedOut = new Promise<IsolatedResult>((resolve) => {
    kill = setTimeout(() => {
      proc.kill("SIGKILL");
      resolve({ ok: false, reason: `timed out after ${Math.round(r.timeoutMs / 1000)} s` });
    }, r.timeoutMs);
  });
  const finished = (async (): Promise<IsolatedResult> => {
    const out = await readCapped(proc.stdout as ReadableStream<Uint8Array>, r.maxOut);
    if (out === null) {
      proc.kill("SIGKILL");
      return { ok: false, reason: "answer too large" };
    }
    const code = await proc.exited;
    let outer: any;
    try {
      outer = JSON.parse(out);
    } catch {
      return { ok: false, reason: code === 0 ? "claude printed no JSON" : `claude exited with code ${code}` };
    }
    if (outer?.is_error || typeof outer?.result !== "string") return { ok: false, reason: typeof outer?.result === "string" ? `claude reported an error: ${outer.result.slice(0, 160)}` : `claude exited with code ${code}` };
    return { ok: true, text: outer.result, ms: Date.now() - t0 };
  })();
  try {
    return await Promise.race([finished, timedOut]);
  } catch (e) {
    return { ok: false, reason: `claude run failed (${(e as Error).message})` };
  } finally {
    clearTimeout(kill);
  }
}

/** The model's text parsed as one JSON object (a ```json fence tolerated); null otherwise. */
export function parseObject(text: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(text.trim().replace(/^```(?:json)?\s*\n([\s\S]*)\n```$/, "$1"));
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

async function readCapped(stream: ReadableStream<Uint8Array>, max: number): Promise<string | null> {
  const chunks: Uint8Array[] = [];
  let n = 0;
  for await (const c of stream) {
    n += c.length;
    if (n > max) return null;
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString("utf8");
}
