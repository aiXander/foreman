// A small regex tokenizer for fenced code: it returns tokens that the Markdown component renders as
// spans (text nodes only, never HTML). One scanner, configured per language family; good enough to
// colour keywords, strings, comments and numbers in agent replies, not a full grammar.

export type TokenKind = "kw" | "str" | "com" | "num" | "lit" | "key";
export type Token = { k: TokenKind | null; v: string };

/** `keys`: an extra pattern coloured as a key (JSON keys, YAML keys, shell variables); `caseless`: words match in any case. */
type Lang = { comment: string[]; words: Record<string, TokenKind>; strings: string[]; keys?: string; caseless?: boolean };

const set = (k: TokenKind, words: string) => Object.fromEntries(words.split(" ").map((w) => [w, k]));
const STR = {
  dq: String.raw`"(?:[^"\\\n]|\\.)*"?`,
  sq: String.raw`'(?:[^'\\\n]|\\.)*'?`,
  bt: String.raw`\x60(?:[^\x60\\]|\\[\s\S])*\x60?`,
  py: String.raw`(?:"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$))`,
};
const COM = { slash: String.raw`\/\/[^\n]*`, block: String.raw`\/\*[\s\S]*?(?:\*\/|$)`, hash: String.raw`#[^\n]*`, dash: String.raw`--[^\n]*` };

const JS: Lang = {
  comment: [COM.slash, COM.block],
  strings: [STR.dq, STR.sq, STR.bt],
  words: {
    ...set("kw", "as async await break case catch class const continue default delete do else enum export extends finally for from function if implements import in instanceof interface let new of private protected public readonly return satisfies static super switch this throw try type typeof var void while yield keyof declare namespace abstract"),
    ...set("lit", "true false null undefined NaN Infinity"),
  },
};
const LANGS: Record<string, Lang> = {
  js: JS,
  json: { comment: [COM.slash, COM.block], strings: [STR.dq], words: set("lit", "true false null"), keys: String.raw`"(?:[^"\\\n]|\\.)*"(?=\s*:)` },
  bash: {
    comment: [COM.hash],
    strings: [STR.dq, STR.sq],
    words: { ...set("kw", "if then else elif fi for while until do done case esac in function return export local readonly set unset source exit"), ...set("lit", "true false") },
    keys: String.raw`\$\{?[\w@#?$!*-]+\}?`,
  },
  python: {
    comment: [COM.hash],
    strings: [STR.py, STR.dq, STR.sq],
    words: {
      ...set("kw", "and as assert async await break class continue def del elif else except finally for from global if import in is lambda match case nonlocal not or pass raise return try while with yield self"),
      ...set("lit", "True False None"),
    },
  },
  rust: {
    comment: [COM.slash, COM.block],
    strings: [STR.dq],
    words: {
      ...set("kw", "as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type unsafe use where while"),
      ...set("lit", "true false None Some Ok Err"),
    },
  },
  sql: {
    caseless: true,
    comment: [COM.dash, COM.block],
    strings: [STR.sq, STR.dq],
    words: {
      ...set("kw", "select from where and or not insert into values update set delete create table index view drop alter add column primary key foreign references join left right inner outer full on as group by order having limit offset distinct union all case when then else end with returning begin commit rollback if exists default unique asc desc is in like between"),
      ...set("lit", "null true false"),
    },
  },
  yaml: { comment: [COM.hash], strings: [STR.dq, STR.sq], words: set("lit", "true false null yes no on off ~"), keys: String.raw`(?:^|(?<=\n))[ \t-]*[\w.\/-]+(?=\s*:)` },
};
const ALIASES: Record<string, string> = {
  ts: "js", typescript: "js", tsx: "js", jsx: "js", javascript: "js", mjs: "js", cjs: "js", jsonc: "json", json5: "json",
  sh: "bash", shell: "bash", zsh: "bash", console: "bash", shellsession: "bash", py: "python", rs: "rust", yml: "yaml", postgres: "sql", sqlite: "sql",
};
const lang = (name: string): Lang | undefined => LANGS[ALIASES[name] ?? name];
const NUM = String.raw`\b(?:0x[\da-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)\b`;
const WORD = String.raw`[A-Za-z_$][\w$]*`;
/** Highlighting a huge block costs more than it gives. */
const MAX_CHARS = 20_000;

const compiled = new Map<Lang, RegExp>();
function scanner(l: Lang): RegExp {
  let re = compiled.get(l);
  if (!re) {
    const alt = [`(${l.comment.join("|")})`, `(${l.keys ?? "(?!)"})`, `(${l.strings.join("|")})`, `(${NUM})`, `(${WORD})`];
    compiled.set(l, (re = new RegExp(alt.join("|"), "g")));
  }
  return re;
}

/** True when `name` (a fence's language) gets token colours. */
export const highlightable = (name: string | undefined) => !!name && !!lang(name);

/** The scanner's groups in order: comment, key, string, number; else a word, coloured only when listed. */
const GROUP_KINDS = ["com", "key", "str", "num"] as const;
function kindOf(l: Lang, m: RegExpMatchArray): TokenKind | null {
  const g = GROUP_KINDS.findIndex((_, j) => m[j + 1]);
  if (g >= 0) return GROUP_KINDS[g]!;
  const w = l.caseless ? m[5]!.toLowerCase() : m[5]!;
  return Object.hasOwn(l.words, w) ? l.words[w]! : null;
}

/** Tokens covering `code` exactly (concatenating every `v` gives `code` back). */
export function highlight(code: string, name: string): Token[] {
  const l = lang(name);
  if (!l || code.length > MAX_CHARS) return [{ k: null, v: code }];
  const out: Token[] = [];
  let at = 0;
  for (const m of code.matchAll(scanner(l))) {
    const k = kindOf(l, m);
    if (!k) continue;
    if (m.index > at) out.push({ k: null, v: code.slice(at, m.index) });
    out.push({ k, v: m[0] });
    at = m.index + m[0].length;
  }
  if (at < code.length) out.push({ k: null, v: code.slice(at) });
  return out;
}

/** A `diff` block's line classes: added, removed, hunk/file header, or context. */
export function diffLines(code: string): { k: "add" | "del" | "hunk" | null; v: string }[] {
  return code.split("\n").map((v) => ({
    k: /^(\+\+\+|---)( |$)|^@@|^diff |^index /.test(v) ? "hunk" : v.startsWith("+") ? "add" : v.startsWith("-") ? "del" : null,
    v,
  }));
}
