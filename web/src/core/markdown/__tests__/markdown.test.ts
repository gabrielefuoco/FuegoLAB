import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  isExternalUrl,
  Markdown,
  splitUnclosedDisplayMath,
} from "../Markdown";

describe("Markdown (pure SSR & sanitization)", () => {
  test("isExternalUrl distingue link http/https da link relativi o javascript", () => {
    expect(isExternalUrl("https://example.com")).toBe(true);
    expect(isExternalUrl("http://localhost:3000")).toBe(true);
    expect(isExternalUrl("/books")).toBe(false);
    expect(isExternalUrl("mailto:test@example.com")).toBe(false);
  });

  test("renderizza GFM (lista, tabella, codice), KaTeX ($ e $$), link esterni sicuri e sanifica l'HTML raw / javascript:", () => {
    const source = [
      "# Titolo",
      "",
      "Testo **grassetto** e *corsivo* con `codiceInline`.",
      "",
      "- Voce 1",
      "- Voce 2",
      "",
      "| Col A | Col B |",
      "| --- | --- |",
      "| 1 | 2 |",
      "",
      "```ts",
      "const x = 42;",
      "```",
      "",
      "Formula inline $E = mc^2$ e blocco:",
      "",
      "$$",
      "\\int_0^1 x^2 \\, dx = \\frac{1}{3}",
      "$$",
      "",
      "[Link esterno](https://example.com) e [XSS](javascript:alert(1))",
      "",
      "<script>window.__xss=1</script>",
    ].join("\n");

    const html = renderToStaticMarkup(createElement(Markdown, { source }));

    expect(html.includes("<h1>Titolo</h1>")).toBe(true);
    expect(html.includes("<strong>grassetto</strong>")).toBe(true);
    expect(html.includes("<em>corsivo</em>")).toBe(true);
    expect(html.includes("<code>codiceInline</code>")).toBe(true);
    expect(html.includes("<ul>")).toBe(true);
    expect(html.includes('<div class="md-table-wrap"><table>')).toBe(true);
    expect(html.includes("<pre><code")).toBe(true);
    expect(html.includes('class="katex"')).toBe(true);
    expect(html.includes('class="katex-display"')).toBe(true);
    expect(
      html.includes(
        'href="https://example.com" target="_blank" rel="noopener noreferrer"',
      ),
    ).toBe(true);
    expect(html.includes('node="')).toBe(false);
    expect(html.includes("javascript:")).toBe(false);
    expect(html.includes("<script>")).toBe(false);
    expect(html.includes("window.__xss")).toBe(false);
    expect(html.includes("&lt;script&gt;")).toBe(false);
  });

  test("splitUnclosedDisplayMath isola blocchi $$ aperti e ignora $$ dentro code fence o inline code", () => {
    expect(splitUnclosedDisplayMath("$$\na^2\n$$")).toEqual({
      stable: "$$\na^2\n$$",
      pendingMath: null,
    });
    expect(splitUnclosedDisplayMath("Testo:\n$$\n\\frac{1}{2")).toEqual({
      stable: "Testo:\n",
      pendingMath: "$$\n\\frac{1}{2",
    });
    expect(splitUnclosedDisplayMath("```md\n$$\n\\frac{1}{2\n```")).toEqual({
      stable: "```md\n$$\n\\frac{1}{2\n```",
      pendingMath: null,
    });
    expect(splitUnclosedDisplayMath("Usa `$$` nel testo")).toEqual({
      stable: "Usa `$$` nel testo",
      pendingMath: null,
    });
  });

  test("renderizza blocchi $$ incompleti come testo grezzo senza katex-error e non lancia su LaTeX malformato", () => {
    const unclosed = "Calcolo in corso:\n$$\n\\frac{1}{2";
    const unclosedHtml = renderToStaticMarkup(
      createElement(Markdown, { source: unclosed }),
    );
    expect(unclosedHtml.includes("katex-error")).toBe(false);
    expect(unclosedHtml.includes("\\frac{1}{2")).toBe(true);

    const malformed = "$$\n\\frac{1}{\n$$";
    const malformedHtml = renderToStaticMarkup(
      createElement(Markdown, { source: malformed }),
    );
    expect(malformedHtml.includes("md-prose")).toBe(true);
  });
});
