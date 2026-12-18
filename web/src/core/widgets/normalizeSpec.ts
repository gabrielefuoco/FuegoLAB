/**
 * Normalizza vecchi programmi OpenUI Lang prima del parse per tollerare errori noti dei
 * widget già salvati in cronologia, senza cambiare il contratto per quelli nuovi.
 */

const TOP_COMPONENT_RE = /^(?:IconText|ImageText|Text)\s*\(/;
const METRIC_COMPONENT_RE = /^MetricIndicatorInline\s*\(/;
const IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function isIdentChar(ch: string): boolean {
  return /[A-Za-z0-9_$]/.test(ch);
}

/** Avanza oltre una stringa quotata (`"..."` o `'...'`) gestendo gli escape `\`. */
function skipString(source: string, start: number): number {
  const quote = source[start];
  let i = start + 1;
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === quote) return i + 1;
    i += 1;
  }
  return source.length;
}

/** Raccoglie i nomi di variabile legati a componenti `top` (`IconText`/`ImageText`/`Text`) o `MetricIndicatorInline`. */
function collectComponentBindings(source: string): {
  topVars: Set<string>;
  metricVars: Set<string>;
} {
  const topVars = new Set<string>();
  const metricVars = new Set<string>();
  for (const line of source.split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(.+)$/.exec(line);
    if (!match) continue;
    const [, name, rhs] = match;
    if (!name || !rhs) continue;
    const trimmed = rhs.trim();
    if (TOP_COMPONENT_RE.test(trimmed)) topVars.add(name);
    else if (METRIC_COMPONENT_RE.test(trimmed)) metricVars.add(name);
  }
  return { topVars, metricVars };
}

/** Estrae i primi argomenti top-level dentro `(` fino a `)` (o fine stringa). */
function readCallArgs(source: string, openParenIdx: number): {
  argsStart: number;
  args: string[];
} {
  const argsStart = openParenIdx + 1;
  const args: string[] = [];
  let depthParen = 1;
  let depthBracket = 0;
  let depthBrace = 0;
  let argStart = argsStart;
  let i = argsStart;

  while (i < source.length && depthParen > 0) {
    const ch = source[i]!;
    if (ch === '"' || ch === "'") {
      i = skipString(source, i);
      continue;
    }
    if (ch === "(") depthParen += 1;
    else if (ch === ")") {
      depthParen -= 1;
      if (depthParen === 0) {
        const last = source.slice(argStart, i).trim();
        if (last.length > 0 || args.length > 0) args.push(last);
        break;
      }
    } else if (ch === "[") depthBracket += 1;
    else if (ch === "]") depthBracket = Math.max(0, depthBracket - 1);
    else if (ch === "{") depthBrace += 1;
    else if (ch === "}") depthBrace = Math.max(0, depthBrace - 1);
    else if (
      ch === "," &&
      depthParen === 1 &&
      depthBracket === 0 &&
      depthBrace === 0
    ) {
      args.push(source.slice(argStart, i).trim());
      argStart = i + 1;
    }
    i += 1;
  }

  if (depthParen > 0) {
    const tail = source.slice(argStart).trim();
    if (tail.length > 0) args.push(tail);
  }

  return { argsStart, args };
}

function isMissingOverviewId(
  args: string[],
  topVars: Set<string>,
  metricVars: Set<string>,
): boolean {
  const first = args[0]?.trim() ?? "";
  if (!first) return false;
  if (first.startsWith('"') || first.startsWith("'")) return false;
  if (TOP_COMPONENT_RE.test(first)) return true;
  if (IDENT_RE.test(first) && topVars.has(first)) return true;
  if (args.length === 2) {
    const second = args[1]?.trim() ?? "";
    if (
      METRIC_COMPONENT_RE.test(second) ||
      (IDENT_RE.test(second) && metricVars.has(second))
    ) {
      return true;
    }
  }
  return false;
}

/**
 * `OverviewCardItem(id?: string, top: IconText | ImageText | Text, bottom?: MetricIndicatorInline)`
 * vuole la stringa `id` come primo argomento, ma vecchi widget omettono `id` passando
 * subito `IconText(...)` (o un riferimento a esso): questo inserisce un id sintetico
 * prima del parse così il parser non emette `parser/type-mismatch` su `/id`.
 */
export function normalizeOpenUiSpec(source: string): string {
  if (!source.includes("OverviewCardItem")) return source;

  const { topVars, metricVars } = collectComponentBindings(source);
  const out: string[] = [];
  let cursor = 0;
  let i = 0;
  let synthIndex = 0;

  while (i < source.length) {
    const ch = source[i]!;
    if (ch === '"' || ch === "'") {
      i = skipString(source, i);
      continue;
    }

    if (
      source.startsWith("OverviewCardItem", i) &&
      (i === 0 || !isIdentChar(source[i - 1]!)) &&
      (i + 16 >= source.length || !isIdentChar(source[i + 16]!))
    ) {
      let j = i + 16;
      while (j < source.length && /\s/.test(source[j]!)) j += 1;
      if (source[j] === "(") {
        const { argsStart, args } = readCallArgs(source, j);
        if (isMissingOverviewId(args, topVars, metricVars)) {
          synthIndex += 1;
          out.push(source.slice(cursor, argsStart));
          out.push(`"overview-${synthIndex}", `);
          cursor = argsStart;
        }
        i = argsStart;
        continue;
      }
    }

    i += 1;
  }

  if (cursor === 0) return source;
  out.push(source.slice(cursor));
  return out.join("");
}
