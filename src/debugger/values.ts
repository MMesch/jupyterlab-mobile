/**
 * Values beside lines: joining inlineValues replies per display line, and
 * working out values at a stop from the frame's variables for kernels
 * without inlineValues (DEBUGGER.md, sections 4.3 and 5). No imports.
 */
import { IInlineValue } from "./protocol";

export interface ILineDisplay {
  /** Line the text is shown at the end of (1-based). */
  line: number;
  /** Short text: entries joined by " · ". */
  text: string;
  entries: IInlineValue[];
}

export const JOIN = " · ";

/** Shorten to `max` characters on one line, ending with … if cut. */
export function shorten(text: string, max: number): string {
  const one = text.replace(/\s*\n\s*/g, " ").trim();
  if (one.length <= max) {
    return one;
  }
  return one.slice(0, Math.max(1, max - 1)).trimEnd() + "…";
}

/**
 * Group inlineValues entries by the line they are shown at (endLine, else
 * line), keeping their order; several entries on one line are joined.
 * `lineCount` drops entries beyond the cell (a stale reply).
 */
export function displayLines(
  values: IInlineValue[],
  lineCount?: number,
): ILineDisplay[] {
  const byLine = new Map<number, IInlineValue[]>();
  for (const v of values) {
    if (!v || typeof v.line !== "number") {
      continue;
    }
    const at =
      typeof v.endLine === "number" && v.endLine >= v.line ? v.endLine : v.line;
    if (at < 1 || (lineCount !== undefined && at > lineCount)) {
      continue;
    }
    const list = byLine.get(at) ?? [];
    list.push(v);
    byLine.set(at, list);
  }
  return [...byLine.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([line, entries]) => ({
      line,
      entries,
      text:
        entries.length > 1 ? entries.map(labelled).join(JOIN) : entries[0].text,
    }));
}

/**
 * Several values on one line: each says whose it is ("a = 1 · b = 2"). A
 * single value stands alone: the line already starts with its name.
 */
function labelled(e: IInlineValue): string {
  if (!e.name) {
    return e.text;
  }
  const t = e.text.trimStart();
  const named =
    t.startsWith(`${e.name} =`) ||
    t.startsWith(`${e.name}:`) ||
    t.startsWith(`${e.name} :=`);
  return named ? e.text : `${e.name} = ${e.text}`;
}

/**
 * Whether a reply still describes the cell: same run (execution count, when
 * the kernel gave one) and the cell not edited since.
 */
export function stillValid(
  replyExecutionCount: number | undefined,
  cellExecutionCount: number | null | undefined,
  editedSinceRun: boolean,
): boolean {
  if (editedSinceRun) {
    return false;
  }
  if (replyExecutionCount === undefined || replyExecutionCount === null) {
    return true;
  }
  return replyExecutionCount === cellExecutionCount;
}

// ------------------------------------------------------------- stop values

const KEYWORDS = new Set([
  "False",
  "None",
  "True",
  "and",
  "as",
  "assert",
  "async",
  "await",
  "break",
  "class",
  "continue",
  "def",
  "del",
  "elif",
  "else",
  "except",
  "finally",
  "for",
  "from",
  "global",
  "if",
  "import",
  "in",
  "is",
  "lambda",
  "nonlocal",
  "not",
  "or",
  "pass",
  "raise",
  "return",
  "try",
  "while",
  "with",
  "yield",
  "match",
  "case",
]);

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The code of a line without strings and comments (kept the same length). */
export function stripLine(line: string): string {
  let out = "";
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === "\\") {
        out += "  ";
        i++;
        continue;
      }
      if (line.startsWith(quote, i)) {
        out += " ".repeat(quote.length);
        i += quote.length - 1;
        quote = null;
        continue;
      }
      out += " ";
      continue;
    }
    if (c === "#") {
      break;
    }
    if (c === '"' || c === "'") {
      quote = line.startsWith(c.repeat(3), i) ? c.repeat(3) : c;
      out += " ".repeat(quote.length);
      i += quote.length - 1;
      continue;
    }
    out += c;
  }
  return out;
}

/** Split at a character outside brackets. */
function splitTop(text: string, sep: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if ("([{".includes(c)) {
      depth++;
    } else if (")]}".includes(c)) {
      depth--;
    } else if (depth === 0 && c === sep) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

/** Names in an assignment target: `a`, `a, b`, `(a, *b)`, `a: int`. */
function targetNames(target: string): string[] {
  const t = target
    .trim()
    .replace(/^\(|\)$/g, "")
    .replace(/^\[|\]$/g, "");
  const names: string[] = [];
  for (const part of splitTop(t, ",")) {
    const p = part
      .trim()
      .replace(/^\*/, "")
      .split(":")[0]
      .trim()
      .replace(/^\(|\)$/g, "");
    if (NAME.test(p) && !KEYWORDS.has(p)) {
      names.push(p);
    } else if (p.includes(",")) {
      names.push(...targetNames(p));
    }
  }
  return names;
}

/** Positions of `=` that assign (not ==, <=, >=, !=, or keyword args). */
function assignmentSplits(code: string): number[] {
  const at: number[] = [];
  let depth = 0;
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if ("([{".includes(c)) {
      depth++;
    } else if (")]}".includes(c)) {
      depth--;
    } else if (c === "=" && depth === 0) {
      const prev = code[i - 1] ?? "";
      const next = code[i + 1] ?? "";
      if (next === "=" || "=<>!".includes(prev)) {
        if (next === "=") {
          i++;
        }
        continue;
      }
      at.push(i);
    }
  }
  return at;
}

/**
 * Names a line of Python binds: assignment targets (also chained and
 * annotated), augmented assignment, `for` targets, `with … as`, walrus.
 * Attribute and subscript targets (`a.b = 1`, `a[0] = 1`) bind nothing.
 */
export function boundNames(line: string): string[] {
  const code = stripLine(line).trim();
  if (!code) {
    return [];
  }
  const names: string[] = [];
  const add = (list: string[]) => {
    for (const n of list) {
      if (!names.includes(n)) {
        names.push(n);
      }
    }
  };
  // a definition with parameters, as in quiri or PureScript-like languages:
  // `speed p := norm p.vel` binds `speed` (not its parameter `p`)
  const def = code.match(/^([A-Za-z_]\w*)(?:\s+[A-Za-z_]\w*)+\s*:?=(?!=)/);
  if (
    def &&
    !/^(?:async|for|with|if|elif|while|def|class|return|import|from|del|global|nonlocal|lambda|not|assert|print)$/.test(
      def[1],
    )
  ) {
    add([def[1]]);
    return names;
  }
  // walrus anywhere
  for (const m of code.matchAll(/([A-Za-z_][A-Za-z0-9_]*)\s*:=/g)) {
    add([m[1]]);
  }
  let m: RegExpMatchArray | null;
  if ((m = code.match(/^(?:async\s+)?for\s+(.+?)\s+in\s/))) {
    add(targetNames(m[1]));
    return names;
  }
  if (/^(?:async\s+)?with\s/.test(code)) {
    for (const mm of code.matchAll(
      /\bas\s+(\(?[A-Za-z_][\w\s,()]*?\)?)\s*(?:,|:\s*$|$)/g,
    )) {
      add(targetNames(mm[1]));
    }
    return names;
  }
  if (
    /^(def|class|import|from|return|if|elif|while|else|try|except|finally|del|assert|raise|global|nonlocal|lambda|yield|await|pass|break|continue)\b/.test(
      code,
    )
  ) {
    return names;
  }
  if (
    (m = code.match(
      /^([A-Za-z_][A-Za-z0-9_]*)\s*(?:\+|-|\*\*?|\/\/?|%|@|&|\||\^|>>|<<)=/,
    ))
  ) {
    add([m[1]]);
    return names;
  }
  const splits = assignmentSplits(code);
  if (splits.length) {
    let start = 0;
    for (const i of splits) {
      add(targetNames(code.slice(start, i)));
      start = i + 1;
    }
  } else if ((m = code.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*[^=]+$/))) {
    // annotation without value binds nothing
  }
  return names;
}

export interface IVariableValue {
  value: string;
  type?: string;
  variablesReference?: number;
}

/** Leading spaces, counting a tab as 8. */
function indentOf(line: string): number {
  let n = 0;
  for (const c of line) {
    if (c === " ") {
      n++;
    } else if (c === "\t") {
      n += 8 - (n % 8);
    } else {
      break;
    }
  }
  return n;
}

/**
 * The first line (1-based) of the function body that contains `line`, or 1
 * if it is at module level.
 */
export function enclosingStart(lines: string[], line: number): number {
  let indent = indentOf(lines[line - 1] ?? "");
  for (let i = line - 2; i >= 0; i--) {
    const text = lines[i];
    if (!text.trim() || text.trim().startsWith("#")) {
      continue;
    }
    const ind = indentOf(text);
    if (ind < indent) {
      if (/^\s*(async\s+)?def\s/.test(text)) {
        return i + 2;
      }
      indent = ind;
    }
  }
  return 1;
}

/**
 * Values at a stop, for kernels without inlineValues: for each line before
 * the current one (in the same function), the names it binds that the
 * frame's variables have. A name bound on several lines shows only on the
 * last of them.
 */
export function stopValues(
  code: string,
  currentLine: number,
  variables: Map<string, IVariableValue>,
  maxTextLength = 40,
): IInlineValue[] {
  const lines = code.split("\n");
  const from = enclosingStart(lines, currentLine);
  const lastLineOf = new Map<string, number>();
  const perLine = new Map<number, string[]>();
  // Continuation lines (inside open brackets) belong to the statement above.
  let depth = 0;
  for (let n = 1; n < currentLine && n <= lines.length; n++) {
    const stripped = stripLine(lines[n - 1]);
    const startsStatement = depth === 0;
    for (const c of stripped) {
      if ("([{".includes(c)) {
        depth++;
      } else if (")]}".includes(c)) {
        depth = Math.max(0, depth - 1);
      }
    }
    if (n < from || !startsStatement) {
      continue;
    }
    const names = boundNames(lines[n - 1]).filter((x) => variables.has(x));
    if (names.length) {
      perLine.set(n, names);
      for (const x of names) {
        lastLineOf.set(x, n);
      }
    }
  }
  const out: IInlineValue[] = [];
  for (const [line, names] of [...perLine.entries()].sort(
    (a, b) => a[0] - b[0],
  )) {
    for (const name of names) {
      if (lastLineOf.get(name) !== line) {
        continue;
      }
      const v = variables.get(name)!;
      out.push({
        line,
        name,
        text: shorten(v.value, maxTextLength),
        fullText: v.value,
        type: v.type ?? "",
        variablesReference: v.variablesReference ?? 0,
      });
    }
  }
  return out;
}
