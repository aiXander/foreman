// The Markdown subset for agent replies and card fields (plan §16): what renders, and that agent
// text can never become markup or a non-http(s) link.
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Markdown } from "../src/ui/components/Markdown";
import { diffLines, highlight } from "../src/ui/highlight";
import { parseInline, parseMarkdown, safeHref } from "../src/ui/markdown";

const text = (v: string) => ({ t: "text" as const, v });

test("blocks: paragraphs, headings, lists, fenced code", () => {
  const md = "## Summary\nFirst line\nsecond line\n\n- one\n- **two**\n  continued\n\n3. c\n4. d\n\n```\n<b>x</b>\n```";
  expect(parseMarkdown(md)).toEqual([
    { t: "h", level: 2, c: [{ t: "text", v: "Summary" }] },
    { t: "p", c: [{ t: "text", v: "First line\nsecond line" }] },
    { t: "ul", items: [{ c: [{ t: "text", v: "one" }] }, { c: [{ t: "strong", c: [{ t: "text", v: "two" }] }, { t: "text", v: " continued" }] }] },
    { t: "ol", start: 3, items: [{ c: [{ t: "text", v: "c" }] }, { c: [{ t: "text", v: "d" }] }] },
    { t: "pre", v: "<b>x</b>" },
  ]);
});

test("inline: code, bold, italic; snake_case and lone markers stay literal", () => {
  expect(parseInline("run `bun test` **now**, *really*")).toEqual([
    { t: "text", v: "run " },
    { t: "code", v: "bun test" },
    { t: "text", v: " " },
    { t: "strong", c: [{ t: "text", v: "now" }] },
    { t: "text", v: ", " },
    { t: "em", c: [{ t: "text", v: "really" }] },
  ]);
  expect(parseInline("open_items_carried and 2 * 3 * 4")).toEqual([{ t: "text", v: "open_items_carried and 2 * 3 * 4" }]);
});

test("raw HTML is text; only absolute http(s) targets become links", () => {
  expect(parseInline('<img src=x onerror="alert(1)">')).toEqual([{ t: "text", v: '<img src=x onerror="alert(1)">' }]);
  expect(parseInline("[docs](https://example.com/a b)")).toEqual([{ t: "link", href: "https://example.com/a%20b", c: [{ t: "text", v: "docs" }] }]);
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "/relative", "vbscript:x"]) {
    expect(parseInline(`[click](${bad})`)).toEqual([{ t: "text", v: `click (${bad})` }]);
    expect(safeHref(bad)).toBeNull();
  }
});

test("GFM table with alignment, escaped pipes and pipes inside code; ragged rows padded", () => {
  const md = "| File | Lines | Note |\n|:-----|------:|:----:|\n| `a|b.ts` | 12 | x \\| y |\n| c.ts | 3 |";
  expect(parseMarkdown(md)).toEqual([
    {
      t: "table",
      align: ["left", "right", "center"],
      head: [[text("File")], [text("Lines")], [text("Note")]],
      rows: [
        [[{ t: "code", v: "a|b.ts" }], [text("12")], [text("x | y")]],
        [[text("c.ts")], [text("3")], []],
      ],
    },
  ]);
  // a pipe in prose followed by a rule is not a table
  expect(parseMarkdown("a | b\n---").map((b) => b.t)).toEqual(["p", "hr"]);
});

test("nested lists with task items, a quote, a rule, strikethrough and a fence language", () => {
  const md = "- [x] done\n- [ ] todo\n  1. first\n  2. ~~second~~\n     - deep\n\n> quoted **bold**\n> > nested\n\n***\n\n```TS\nconst a = 1\n```";
  expect(parseMarkdown(md)).toEqual([
    {
      t: "ul",
      items: [
        { c: [text("done")], checked: true },
        {
          c: [text("todo")],
          checked: false,
          sub: [{ t: "ol", start: 1, items: [{ c: [text("first")] }, { c: [{ t: "del", c: [text("second")] }], sub: [{ t: "ul", items: [{ c: [text("deep")] }] }] }] }],
        },
      ],
    },
    { t: "quote", c: [{ t: "p", c: [text("quoted "), { t: "strong", c: [text("bold")] }] }, { t: "quote", c: [{ t: "p", c: [text("nested")] }] }] },
    { t: "hr" },
    { t: "pre", v: "const a = 1", lang: "ts" },
  ]);
});

test("code tokens round-trip the source; diff lines are classed by +/-", () => {
  const src = 'const x = "a // b"; // note\nreturn 0x1f + 2;';
  const toks = highlight(src, "ts");
  expect(toks.map((t) => t.v).join("")).toBe(src);
  expect(toks.filter((t) => t.k).map((t) => [t.k, t.v])).toEqual([["kw", "const"], ["str", '"a // b"'], ["com", "// note"], ["kw", "return"], ["num", "0x1f"], ["num", "2"]]);
  expect(diffLines("--- a/x\n+++ b/x\n@@ -1 +1 @@\n-old\n+new\n ctx").map((l) => l.k)).toEqual(["hunk", "hunk", "hunk", "del", "add", null]);
});

test("hostile input renders inert: no element, attribute or link from agent text", () => {
  const md = [
    "<script>alert(1)</script>",
    '<img src=x onerror="alert(1)">',
    "[a](javascript:alert(1)) [b](data:text/html,<b>x</b>) javascript:alert(2)",
    "<table><tr><td onclick=alert(1)>cell</td></tr></table>",
    "| <b>h</b> |\n|---|\n| <iframe src=x> |",
    "```html\n<script>x</script>\n```",
    "[".repeat(5000) + "](https://a.example)",
    ">".repeat(5000) + " deep",
  ].join("\n\n");
  const html = renderToStaticMarkup(Markdown({ text: md }));
  expect(html).not.toMatch(/<(script|img|iframe|b)[\s>]| on(click|error)="/); // attributes would carry a raw quote; text has &quot;
  expect(html).not.toMatch(/href="(?!https:\/\/a\.example)/);
  expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  expect(html).toContain("a (javascript:alert(1))");
  expect(html).toContain("&lt;table&gt;&lt;tr&gt;&lt;td onclick=alert(1)&gt;cell");
});
