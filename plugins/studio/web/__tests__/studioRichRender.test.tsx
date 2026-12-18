import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { stripArtifactFrontmatter } from "@fuegolab/shared/artifacts";
import { Markdown } from "@/core/markdown/Markdown";
import { splitFences } from "@/core/widgets/splitFences";

/**
 * Il corpus code-teacher importato in Studio (ticket 206) si legge reso (ticket 207).
 *
 * Il documento è quello che l'import scrive in `studio/<materia>/NN-slug.md` — lo stesso
 * delle fixture di `plugins/studio/server/seed/__tests__/importCorpus.test.ts` e dello
 * scenario e2e `studioE2E.test.ts`: frontmatter derivato in testa, poi la lezione del
 * corpus così com'era, coi suoi pezzi: **callout** GitHub, **tabella**, **mermaid**,
 * **formula** KaTeX.
 *
 * Si passa dallo stesso motore ricco di chat e artefatti (`splitFences` →
 * `Markdown`), come nel test del Briefing: qui non c'è nessuna fence `openui-lang`,
 * quindi tutti i segmenti sono prosa.
 */

const LEZIONE_DAL_CORPUS = `---
title: "Nomi, oggetti e mutabilità in Python"
date: 2026-12-01
tags: ["python-base"]
status: pubblicata
order: 1
---

# Nomi, oggetti e mutabilità in Python

_Una variabile non è una scatola: è un'etichetta incollata a un oggetto._

![schema](img/schema.png)

> [!IMPORTANT] Quando usare is e quando usare ==
> Usa \`is\` solo per i singleton.

| Tipo | Categoria |
| --- | --- |
| \`list\` | Mutabile |
| \`tuple\` | Immutabile |

\`\`\`mermaid
flowchart LR
  A["nome"] --> B["oggetto"]
\`\`\`

Formula in linea: $x^2 + y^2 = z^2$.

$$
\\int_0^1 x^2 \\, dx = \\frac{1}{3}
$$
`;

function renderLesson(markdown: string): string {
  // La superficie degli artefatti non mostra il frontmatter: si legge il corpo.
  const body = stripArtifactFrontmatter(markdown);
  const segments = splitFences(body);
  expect(segments.every((segment) => segment.kind === "text")).toBe(true);
  return segments
    .map((segment) =>
      renderToStaticMarkup(createElement(Markdown, { source: segment.value })),
    )
    .join("\n");
}

describe("Studio: il corpus code-teacher importato si legge reso (207)", () => {
  test("markdown, callout, tabella, mermaid, formula", () => {
    const html = renderLesson(LEZIONE_DAL_CORPUS);

    // Markdown: il titolo della lezione è l'H1, il sottotitolo in corsivo c'è.
    expect(html).toContain("<h1>Nomi, oggetti e mutabilità in Python</h1>");
    expect(html).toContain("<em>Una variabile non è una scatola");

    // Callout in stile GitHub: il blockquote `[!IMPORTANT]` diventa un callout reso
    // (etichetta e tinta in CSS, marcatore tolto dal testo), col codice inline reso
    // (non è HTML grezzo da sanificare: resta prosa markdown).
    expect(html).toContain("md-callout md-callout-important");
    expect(html).toContain("Quando usare is e quando usare ==");
    expect(html).not.toContain("[!IMPORTANT]");
    expect(html).toContain("Usa <code>is</code> solo per i singleton.");

    // Tabella GFM nella sua cornice scorrevole.
    expect(html).toContain('<div class="md-table-wrap"><table>');
    expect(html).toContain("<th>Tipo</th>");
    expect(html).toContain("<th>Categoria</th>");
    expect(html).toContain("<td><code>list</code></td>");
    expect(html).toContain("<td>Mutabile</td>");
    expect(html).toContain("<td><code>tuple</code></td>");

    // Mermaid: facciata lazy col sorgente del diagramma, nessuno script nell'SSR.
    expect(html).toContain("md-mermaid");
    expect(html).toContain('data-mermaid-state="loading"');
    expect(html).toContain("flowchart LR");
    expect(html).toContain("oggetto");
    expect(html).not.toContain("language-mermaid");

    // Formule KaTeX: quella in linea e quella in blocco, senza errori di resa.
    expect(html).toContain('class="katex"');
    expect(html).toContain('class="katex-display"');
    expect(html).not.toContain("katex-error");

    // L'immagine accanto alla lezione resta un riferimento relativo (nessun URL inventato).
    expect(html).toContain('src="img/schema.png"');

    // Il frontmatter non finisce nella prosa resa: si legge solo il corpo.
    expect(html).not.toContain("tags:");
    expect(html).not.toContain("pubblicata");
  });

  test("la fence openui-lang, se c'è, resta un widget: il documento di Studio passa dallo stesso split", () => {
    const segments = splitFences(
      stripArtifactFrontmatter(`${LEZIONE_DAL_CORPUS}\n\`\`\`openui-lang\nroot = Card([])\n\`\`\`\n`),
    );
    expect(segments.map((segment) => segment.kind)).toEqual(["text", "widget"]);
  });
});
