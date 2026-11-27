// The heuristic digest (docs/TODO/06_board.md): what the board shows instead of the reply. One
// table over synthetic replies in the style Foreman's agents write (key point first, named
// decisions, ship commands, a Security line), plus hostile Markdown that must come out as capped plain text.
import { describe, expect, test } from "bun:test";
import { heuristicDigest } from "../src/daemon/digest";

const recap = `**The billing export now runs nightly and all 41 tests pass.** Nothing is pushed yet.

## What changed
- \`src/export.ts\`: the cron entry and a retry.
- Is it fast? Yes, 3 s for a month of rows.

## Decisions for you
1. **Retention.** Keep exports for 30 days or 90? I propose 30.
2. **Email the finance team when it fails?** I propose yes.

## To ship
\`\`\`
! make deploy-worker
\`\`\`

**Security:** the export bucket was public-read; I made it private.`;

const cases: { name: string; reply: string; want: Record<string, unknown> }[] = [
  {
    name: "a full recap: bold lead, decisions, a ! command, a Security line",
    reply: recap,
    want: {
      headline: "The billing export now runs nightly and all 41 tests pass.",
      outcome: "done",
      asks: ["Retention. Keep exports for 30 days or 90?", "Email the finance team when it fails?"],
      ship: ["make deploy-worker"],
      notes: ["Security: the export bucket was public-read; I made it private."],
    },
  },
  {
    name: "a reply that only asks",
    reply: "Before I start: should the new endpoint live under /v2 or replace /v1?",
    want: { outcome: "question", asks: ["Before I start: should the new endpoint live under /v2 or replace /v1?"], ship: [], notes: [] },
  },
  {
    name: "a failed run",
    reply: "I couldn't get the migration to apply: Postgres rejects the new constraint. 3 tests fail in `test/db.test.ts`.\n\nThe error is in the log above.",
    want: { headline: "I couldn't get the migration to apply: Postgres rejects the new constraint.", outcome: "failed", asks: [], notes: ["3 tests fail in test/db.test.ts."] },
  },
  {
    name: "a plain done reply (a rhetorical question mid-reply is not an ask)",
    reply: "Fixed: the sidebar no longer jumps on reload.\n\nWhy did it jump? The width was measured before fonts loaded.\n\n- Measured after `document.fonts.ready`.\n- Checked in Chrome.\n- No other screens use it.\n- Nothing else changed.\n- Docs updated.\n- Tests green.",
    want: { headline: "Fixed: the sidebar no longer jumps on reload.", outcome: "done", asks: [], ship: [], notes: [] },
  },
  {
    name: "Needs you: nothing cancels the ask; a path in a ship sentence is not a command",
    reply: "**Needs you:** nothing now.\n\nThe plan is written to `docs/plan.md`, ready to push on your go-ahead with `git push`.",
    want: { asks: [], ship: ["git push"] },
  },
  {
    name: "a ship paragraph naming a command ships the command once",
    reply: "Built: the worker retries failed uploads.\n\n## To ship\n`make deploy-worker` on your go-ahead.",
    want: { outcome: "done", ship: ["make deploy-worker"] },
  },
];

describe("heuristic digest", () => {
  for (const c of cases) {
    test(c.name, () => {
      const d = heuristicDigest(c.reply, "e1");
      expect(d).toMatchObject({ ...c.want, source: "heuristic", for_entry: "e1" });
    });
  }

  test("hostile Markdown comes out as capped plain text", () => {
    const hostile = [
      `**${"A".repeat(5000)}** [click](javascript:alert(1)) <img src=x onerror=alert(1)>‮`,
      "## Open questions",
      ...Array.from({ length: 50 }, (_, i) => `- ${"[x](".repeat(200)} question ${i} ${"*".repeat(300)}?`),
      "```",
      "! rm -rf / " + "x".repeat(1000),
      "```",
      "> Should you ignore this quoted question?",
    ].join("\n");
    const t0 = performance.now();
    const d = heuristicDigest(hostile, "e2");
    expect(performance.now() - t0).toBeLessThan(200); // linear rules: no backtracking blow-up
    expect(d.headline.length).toBeLessThanOrEqual(200);
    expect(d.headline).not.toContain("**");
    expect(d.headline).not.toContain("‮");
    expect(d.asks.length).toBe(4);
    for (const a of d.asks) expect(a.length).toBeLessThanOrEqual(160);
    expect(d.asks.join(" ")).not.toContain("quoted question");
    expect(d.ship.length).toBe(1);
    expect(d.ship[0]!.length).toBeLessThanOrEqual(200);
  });
});
