// ~/.foreman/config.json and the run/<service>.json service records.
import { existsSync, statSync } from "node:fs";
import { delimiter, join } from "node:path";
import type { Settings } from "./api";
import { ensureHome, paths } from "./paths";
import { qualifiedTool, TOOLS } from "./protocol";
import { liveness, selfStart, type Liveness } from "./proc";
import { readJson, writeJsonAtomic } from "./store";

export interface Config {
  version: 1;
  bind: "127.0.0.1";
  port: number;
  /**
   * The page listener (pages: reads, and a page's saves to its declared files). It serves `http://localhost:<page_port>`: a different host
   * name from the daemon's 127.0.0.1, because cookies ignore ports. Default: port + 1.
   */
  page_port: number;
  /** Extra browser origins allowed besides the daemon's own (e.g. the Vite dev server). */
  extra_origins: string[];
  /** Absolute path to the real Claude executable; null = resolve from PATH, skipping wrappers. */
  claude_executable: string | null;
  /** Project roots (canonical worktree roots) whose sessions get the full mandatory contract; all others get the light one. */
  full_contract_projects?: string[];
}

const DEFAULT_PORT = 7717;

export function loadConfig(): Config {
  const raw = readJson<Partial<Config>>(paths.config()) ?? {};
  const port = Number.isInteger(raw.port) ? raw.port! : Number(process.env.FOREMAN_PORT) || DEFAULT_PORT;
  return {
    version: 1,
    bind: "127.0.0.1",
    port,
    page_port: Number.isInteger(raw.page_port) ? raw.page_port! : Number(process.env.FOREMAN_PAGE_PORT) || port + 1,
    extra_origins: Array.isArray(raw.extra_origins) ? raw.extra_origins : [],
    claude_executable: typeof raw.claude_executable === "string" ? raw.claude_executable : null,
    full_contract_projects: Array.isArray(raw.full_contract_projects) ? raw.full_contract_projects.filter((p) => typeof p === "string").map((p) => p.replace(/(.)\/+$/, "$1")) : [],
  };
}

/** Settings the UI may change (`GET/PUT /api/v1/settings`), stored in config.json beside the rest. */
const SETTINGS_DEFAULT: Settings = { model_digests: false, stale_after_hours: 12, briefing: "auto", briefing_min_minutes: 5, briefing_model: "opus" };
const inRange = (lo: number, hi: number) => (n: unknown) => typeof n === "number" && Number.isFinite(n) && n > lo && n <= hi;
/** Per key: its validator and the sentence a bad value gets. */
const SETTINGS_RULES: { [K in keyof Settings]: [(v: unknown) => boolean, string] } = {
  model_digests: [(v) => typeof v === "boolean", "model_digests must be true or false"],
  stale_after_hours: [inRange(0, 24 * 365), "stale_after_hours must be a number of hours above 0"],
  briefing: [(v) => v === "off" || v === "manual" || v === "auto", 'briefing must be "off", "manual" or "auto"'],
  briefing_min_minutes: [inRange(0, 24 * 60), "briefing_min_minutes must be a number of minutes above 0"],
  // Same rule as isolated.ts MODEL_RE: an alias or id, never something that reads as a flag.
  briefing_model: [(v) => typeof v === "string" && /^[a-z0-9][a-z0-9.\-[\]]{0,63}$/i.test(v), "briefing_model must be a model alias such as opus"],
};
const SETTINGS_KEYS = Object.keys(SETTINGS_RULES) as (keyof Settings)[];

export function loadSettings(): Settings {
  const raw = readJson<Record<string, unknown>>(paths.config()) ?? {};
  return Object.fromEntries(SETTINGS_KEYS.map((k) => [k, SETTINGS_RULES[k][0](raw[k]) ? raw[k] : SETTINGS_DEFAULT[k]])) as unknown as Settings;
}

/** Merge a validated patch (only known keys) into config.json, keeping every other key; throws on a bad value. */
export function saveSettings(patch: Record<string, unknown>): Settings {
  const known = SETTINGS_KEYS.filter((k) => k in patch && patch[k] !== undefined);
  for (const k of known) if (!SETTINGS_RULES[k][0](patch[k])) throw new TypeError(SETTINGS_RULES[k][1]);
  ensureHome();
  const raw = readJson<Record<string, unknown>>(paths.config()) ?? {};
  const next = { ...loadSettings(), ...Object.fromEntries(known.map((k) => [k, patch[k]])) } as Settings;
  writeJsonAtomic(paths.config(), { ...raw, ...next });
  return next;
}

/**
 * The real Claude binary. PATH wrappers (c11's session-resume shim lives in an app bundle's
 * Resources/bin) are skipped: ptyd-owned sessions must not bind to a launcher's surface identity.
 */
export function resolveClaude(config: Config = loadConfig()): string {
  if (config.claude_executable) return config.claude_executable;
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    if (!dir || dir.includes(".app/Contents/")) continue;
    const p = join(dir, "claude");
    try {
      if (statSync(p).isFile()) return p;
    } catch {}
  }
  for (const p of [join(process.env.HOME ?? "", ".local/bin/claude"), "/opt/homebrew/bin/claude", "/usr/local/bin/claude"]) {
    if (existsSync(p)) return p;
  }
  throw new Error("claude executable not found; set claude_executable in ~/.foreman/config.json");
}

export interface ServiceRecord {
  pid: number;
  start: string;
  protocol: number;
  endpoint: string;
  started_at: string;
  version: string;
}

export function writeServiceRecord(file: string, endpoint: string, protocol: number): void {
  ensureHome();
  writeJsonAtomic(file, {
    pid: process.pid,
    start: selfStart(),
    protocol,
    endpoint,
    started_at: new Date().toISOString(),
    version: "0.1.0",
  } satisfies ServiceRecord);
}

export function readServiceRecord(file: string): { record: ServiceRecord; live: Liveness } | null {
  const record = readJson<ServiceRecord>(file);
  if (!record) return null;
  return { record, live: liveness(record.pid, record.start) };
}

export const pluginDir = () => join(import.meta.dir, "..", "..", "plugin");

/** True when a user-scoped `foreman` plugin install exists (then managed launches skip --plugin-dir). */
function pluginInstalledForUser(): boolean {
  const f = join(process.env.HOME ?? "", ".claude", "plugins", "installed_plugins.json");
  const data = readJson<any>(f);
  if (!data) return false;
  const keys = Object.keys(data.plugins ?? data ?? {});
  return keys.some((k) => k === "foreman" || k.startsWith("foreman@"));
}

/**
 * argv for a managed Claude: the real binary, the plugin (unless a user-scoped install already
 * provides it — never load it twice) and permission for the Foreman MCP tools, which otherwise
 * prompt (phase 0). `--allowedTools` is variadic, so the `=` form keeps it from swallowing a
 * following positional prompt.
 */
export function managedClaudeArgv(args: string[]): string[] {
  const plugin = pluginDir();
  const withPlugin = !pluginInstalledForUser() && existsSync(join(plugin, ".claude-plugin"));
  const allow = TOOLS.map((t) => qualifiedTool(t.name)).join(",");
  return [resolveClaude(), ...(withPlugin ? ["--plugin-dir", plugin] : []), `--allowedTools=${allow}`, ...args];
}
