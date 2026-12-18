/**
 * Callout GitHub-style nei documenti: `> [!NOTE] …`, `> [!TIP] …`, `> [!IMPORTANT] …`,
 * `> [!WARNING] …`, `> [!CAUTION] …`.
 *
 * Prima restavano testo grezzo dentro un blockquote (`[!NOTE] QUIC: …` si leggeva così,
 * QA UI 2026-12-18). Qui il blockquote diventa un `<div class="md-callout md-callout-<tipo>">`
 * con il marcatore tolto dal testo; etichetta e tinta stanno in `markdown.css`.
 */
interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: {
    hName?: string;
    hProperties?: Record<string, unknown>;
  };
}

const CALLOUT_RE = /^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i;
const KNOWN = new Set(["note", "tip", "important", "warning", "caution"]);

function calloutTypeOf(node: MdNode): string | null {
  if (node.type !== "blockquote" || !node.children?.length) return null;
  const first = node.children[0]!;
  if (first.type !== "paragraph" || !first.children?.length) return null;
  const text = first.children[0]!;
  if (text.type !== "text" || typeof text.value !== "string") return null;
  const match = CALLOUT_RE.exec(text.value);
  if (!match) return null;
  const type = match[1]!.toLowerCase();
  return KNOWN.has(type) ? type : null;
}

function transform(node: MdNode): void {
  if (!node.children) return;
  for (const child of node.children) {
    const type = calloutTypeOf(child);
    if (type) {
      const paragraph = child.children![0]!;
      const text = paragraph.children![0]!;
      const rest = text.value!.replace(CALLOUT_RE, "");
      if (rest.trim().length === 0) {
        paragraph.children!.shift();
        // Una riga sola con il marcatore: il paragrafo può restare vuoto → si toglie.
        if (paragraph.children!.length === 0) child.children!.shift();
      } else {
        text.value = rest;
      }
      child.data = {
        hName: "div",
        hProperties: {
          className: ["md-callout", `md-callout-${type}`],
          "data-callout": type,
        },
      };
    }
    transform(child);
  }
}

export function remarkCallouts() {
  return (tree: unknown): void => {
    transform(tree as MdNode);
  };
}
