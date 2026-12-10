import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { isExternalUrl, Markdown } from "../Markdown";

describe("Markdown (pure SSR & sanitization)", () => {
  test("isExternalUrl distingue link http/https da link relativi o javascript", () => {
    expect(isExternalUrl("https://example.com")).toBe(true);
    expect(isExternalUrl("http://localhost:3000")).toBe(true);
    expect(isExternalUrl("/books")).toBe(false);
    expect(isExternalUrl("mailto:test@example.com")).toBe(false);
  });

  test("renderizza GFM (lista, tabella, codice), KaTeX ($ e $$), link esterni sicuri e blocca HTML raw / javascript:", () => {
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
    expect(html.includes("&lt;script&gt;")).toBe(true);
  });
});
