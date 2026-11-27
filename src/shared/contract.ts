// The contract SessionStart injects as additionalContext (plan §6.3/§8.3), re-injected on every
// startup, resume, clear and compact because /clear and compaction drop it. Two kinds:
// - light (default): Foreman watches; the agent works and summarises as usual, with two optional
//   tools (ask, page). Nothing mandatory, no ack ritual.
// - full: the mandatory card protocol (brief, progress, handover, acks), for projects listed in
//   config `full_contract_projects` (the CRM trial).
// It carries no target: the PreToolUse hook stamps that onto every Foreman call (hooks/stamp.ts).
// The skill (plugin/skills/foreman) holds the full protocol and the schema reference.
import { qualifiedTool, TOOLS } from "./protocol";

export interface ContractInput {
  /** target/source no longer shape the text (the hook stamps the target per call); drop them with their callers. */
  target: string;
  mode: "managed" | "observed";
  source: string;
  /** Tools this build actually serves. */
  tools: string[];
  /** The peers block (peers.ts `contractPeers`); null = none, or they could not be read. */
  peers?: string | null;
  /** This session's throwaway-pages dir (paths.sessionPages); omitted = no Pages section. */
  pagesDir?: string;
  /** The full mandatory protocol instead of the light default (config `full_contract_projects`). */
  full?: boolean;
}

/** One ToolSearch select query for the named tools this build serves. */
const selectLine = (names: readonly string[], served: string[]) =>
  TOOLS.filter((t) => names.includes(t.name) && served.includes(t.name))
    .map((t) => qualifiedTool(t.name))
    .join(",");

export function buildContract(c: ContractInput): string {
  const body = c.full ? fullContract(c) : lightContract(c);
  return [...body, ...(c.peers ? ["", c.peers] : [])].join("\n");
}

function lightContract(c: ContractInput): string[] {
  // foreman_peers only when the peers block below tells the agent to call it.
  const optional = ["foreman_ask", "foreman_page", ...(c.peers ? ["foreman_peers"] : [])].filter((t) => c.tools.includes(t));
  const where = c.pagesDir ? ` (or a throwaway one under ${c.pagesDir})` : "";
  return [
    "# Foreman",
    "Foreman, the human's local dashboard, is watching this session. Nothing here is mandatory: work as you normally would and finish with your normal terminal summary.",
    ...(optional.length
      ? [
          `Optional tools, if they help (load with ToolSearch query "select:${selectLine(optional, c.tools)}"; they identify this session by themselves, take a fresh random UUID as request_id, and work only for you, never inside subagents):`,
          ...(optional.includes("foreman_ask") ? ["- foreman_ask: a decision you want the human to answer with a click."] : []),
          ...(optional.includes("foreman_page") ? [`- foreman_page: show an HTML file from your working directory${where} beside this session (the skill foreman:foreman has the details).`] : []),
        ]
      : []),
    "Messages marked [foreman batch <id>] are the human's own instructions, sent from Foreman.",
    "When a result is easier seen than read (a comparison, a diagram, a table of numbers), write a self-contained HTML file and name its path.",
  ];
}

function fullContract(c: ContractInput): string[] {
  const select = selectLine(TOOLS.map((t) => t.name), c.tools);
  const summary =
    c.mode === "managed"
      ? "This is a Foreman-managed terminal: the handover card is your only end-of-task summary. Do not also write a summary or handover recap in the terminal."
      : "This session runs in the human's own terminal: finish with your normal terminal summary AND call foreman_handover so the card has the review package.";
  return [
    "# Foreman contract (mandatory)",
    "The human supervises this session through Foreman, a local dashboard that shows your brief, progress, questions and handover as a card and lets them steer you.",
    "Foreman identifies this session on every Foreman tool call by itself: there is no id for you to pass. Foreman tools work for you only, never inside subagents.",
    `Before your first Foreman call, load the tools with ToolSearch query "select:${select}", and load the skill foreman:foreman (Skill tool) for the full protocol and schemas. Mutating calls need a fresh random UUID as request_id.`,
    "",
    "Always:",
    "1. Non-trivial task: foreman_brief first; foreman_progress at meaningful milestones, never per tool call; foreman_handover when you finish or stop. Trivial task: brief + handover only.",
    "2. Ask with foreman_ask, never AskUserQuestion. proceed = continue on your default; park = do other independent work first; block = one-way doors only, and then END YOUR TURN: no polling, sleeping or waiting message.",
    "3. Human messages arrive marked [foreman batch <id>] and are the human's instructions. Acknowledge with foreman_inbox: seen, then acted per action (applied / declined / blocked with a note). A repeated batch id is not a new instruction.",
    "4. Everything you write for the human must stand alone: explain the problem or decision inline, never a bare file, section or task pointer.",
    `5. ${summary}`,
    "6. If a Foreman call fails to persist, say so in the terminal; never claim a card or answer exists that wasn't recorded.",
    ...(c.pagesDir && c.tools.includes("foreman_page")
      ? [
          "",
          "Pages: foreman_page shows a plain .html file from your working directory (or a throwaway one under " +
            c.pagesDir +
            ") beside your card. Two channels: direct edits (a toggle, a field, a delete) the page saves itself to the data files you declare writable, with no turn for you (your next Foreman message starts with a line diff of what the page changed since your last one: the human's own edits, take them as their truth); talking and requests to change the page reach you as notes \"[page <title>] <text>\" plus an optional \"context: <json>\", the human's instructions. Change data files with your normal tools: re-read a writable file right before you change it (the human may just have edited it) and make targeted edits, never rewrite it from an older copy; search a large data file (grep, jq) instead of reading it whole. You alone change the page's code; Foreman reloads the frame when files change. The skill's Pages section has the snippets.",
        ]
      : []),
  ];
}
