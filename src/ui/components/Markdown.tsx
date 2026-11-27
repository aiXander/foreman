// Renders agent-written Markdown (see ../markdown.ts) as React text nodes only — never HTML.
// Links open in a new tab with no opener/referrer; only absolute http(s) targets are links.
// Styles: the "Markdown" section at the end of styles.css (md-* classes).
import type { ReactNode } from "react";
import { diffLines, highlight, highlightable } from "../highlight";
import { parseInline, parseMarkdown, type Block, type Inline, type ListItem } from "../markdown";

function spans(xs: Inline[]): ReactNode[] {
  return xs.map((x, i) => {
    switch (x.t) {
      case "text":
        return x.v;
      case "code":
        return (
          <code key={i} className="md-code-inline">
            {x.v}
          </code>
        );
      case "strong":
        return <strong key={i}>{spans(x.c)}</strong>;
      case "em":
        return <em key={i}>{spans(x.c)}</em>;
      case "del":
        return <del key={i}>{spans(x.c)}</del>;
      case "link":
        return (
          <a key={i} href={x.href} target="_blank" rel="noopener noreferrer" className="text-accent underline" title={x.href}>
            {spans(x.c)}
          </a>
        );
    }
  });
}

function item(it: ListItem, j: number): ReactNode {
  return (
    <li key={j} className={it.checked === undefined ? "md-li" : "md-li md-task"}>
      {it.checked !== undefined && <input type="checkbox" checked={it.checked} disabled readOnly className="md-check" />}
      {spans(it.c)}
      {it.sub && <div className="md-sub">{it.sub.map(block)}</div>}
    </li>
  );
}

function code(v: string, lang: string | undefined): ReactNode {
  if (lang === "diff" || lang === "patch")
    return diffLines(v).map((l, j) => (
      <span key={j} className={l.k ? `md-diff md-diff-${l.k}` : "md-diff"}>
        {l.v || " "}
      </span>
    ));
  if (!highlightable(lang)) return v;
  return highlight(v, lang!).map((t, j) => (t.k ? <span key={j} className={`md-tok-${t.k}`}>{t.v}</span> : t.v));
}

function table(b: Extract<Block, { t: "table" }>, i: number): ReactNode {
  const cell = (Tag: "th" | "td", c: Inline[], j: number) => (
    <Tag key={j} style={{ textAlign: b.align[j] ?? undefined }}>
      {spans(c)}
    </Tag>
  );
  return (
    <div key={i} className="md-table-wrap">
      <table className="md-table">
        <thead>
          <tr>{b.head.map((c, j) => cell("th", c, j))}</tr>
        </thead>
        <tbody>
          {b.rows.map((row, r) => (
            <tr key={r}>{row.map((c, j) => cell("td", c, j))}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function block(b: Block, i: number): ReactNode {
  switch (b.t) {
    case "p":
      return (
        <p key={i} className="whitespace-pre-wrap break-words">
          {spans(b.c)}
        </p>
      );
    case "h": {
      const H = `h${Math.min(b.level, 6)}` as "h1";
      return (
        <H key={i} className={`md-h md-h${Math.min(b.level, 4)}`}>
          {spans(b.c)}
        </H>
      );
    }
    case "ul":
      return (
        <ul key={i} className="md-ul">
          {b.items.map(item)}
        </ul>
      );
    case "ol":
      return (
        <ol key={i} start={b.start} className="md-ol">
          {b.items.map(item)}
        </ol>
      );
    case "quote":
      return (
        <blockquote key={i} className="md-quote">
          {b.c.map(block)}
        </blockquote>
      );
    case "hr":
      return <hr key={i} className="md-hr" />;
    case "table":
      return table(b, i);
    case "pre":
      return (
        <div key={i} className="md-pre">
          {b.lang && <div className="md-pre-lang">{b.lang}</div>}
          <pre>
            <code>{code(b.v, b.lang)}</code>
          </pre>
        </div>
      );
  }
}

/** Block Markdown (handover summary, item detail, agent replies). */
export function Markdown({ text, className = "" }: { text: string; className?: string }) {
  return <div className={`md space-y-1.5 ${className}`}>{parseMarkdown(text).map(block)}</div>;
}

/** Inline-only Markdown for one-line fields (item summaries). */
export function InlineMarkdown({ text }: { text: string }) {
  return <>{spans(parseInline(text))}</>;
}
