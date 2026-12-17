interface MdNode {
  type: string;
  lang?: string | null;
  value?: string;
  children?: MdNode[];
}

function transform(node: MdNode): void {
  if (!node.children) return;
  for (let index = 0; index < node.children.length; index += 1) {
    const child = node.children[index]!;
    if (
      child.type === "code" &&
      typeof child.lang === "string" &&
      child.lang.toLowerCase() === "html"
    ) {
      // La fence ```html diventa HTML grezzo: lo parsifica rehype-raw e lo sanifica
      // rehype-sanitize subito dopo, come qualunque blocco HTML scritto nel markdown.
      node.children[index] = {
        type: "html",
        value: typeof child.value === "string" ? child.value : "",
      };
      continue;
    }
    transform(child);
  }
}

/**
 * Trasforma le fence ```html in nodi `html` (mdast), così il blocco passa dallo stesso
 * percorso di sanificazione dell'HTML grezzo. Non tocca le altre linguaggi: ```text
 * resta il modo per mostrare il sorgente HTML.
 */
export function remarkHtmlFences() {
  return (tree: unknown): void => {
    transform(tree as MdNode);
  };
}
