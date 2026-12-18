import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Markdown, escapeCurrencyDollars } from "../Markdown";

function render(source: string): string {
  return renderToStaticMarkup(createElement(Markdown, { source }));
}

/**
 * I `$` di valuta non devono diventare formule: nel briefing reale
 * «**$120.000 in contanti** per grant (fino a $20.000 di overhead)» spariva dentro un
 * unico KaTeX illeggibile. Le formule vere (Studio) restano.
 */
describe("markdown: valuta vs matematica in linea", () => {
  test("escapeCurrencyDollars protegge i $ seguiti da una cifra", () => {
    expect(escapeCurrencyDollars("fino a $100M di grant (120k + $100k crediti)")).toBe(
      "fino a \\$100M di grant (120k + \\$100k crediti)",
    );
    expect(escapeCurrencyDollars("**$120.000 in contanti** (fino a $20.000)")).toBe(
      "**\\$120.000 in contanti** (fino a \\$20.000)",
    );
  });

  test("non tocca formule, blocchi $$, codice e backslash", () => {
    expect(escapeCurrencyDollars("$I = \\frac{9d}{4}$")).toBe("$I = \\frac{9d}{4}$");
    expect(escapeCurrencyDollars("$$\n\\int_0^1 x^2 dx\n$$")).toBe(
      "$$\n\\int_0^1 x^2 dx\n$$",
    );
    expect(escapeCurrencyDollars("`prezzo $10` e \\$5")).toBe("`prezzo $10` e \\$5");
    expect(escapeCurrencyDollars("```sh\necho $1\n```")).toBe("```sh\necho $1\n```");
  });

  test("il documento rende la valuta come testo, non come KaTeX", () => {
    const html = render(
      "Lancia un programma di grant: **$120.000 in contanti** per grant (fino a $20.000 di overhead).",
    );
    expect(html).not.toContain("katex");
    expect(html).toContain("<strong>$120.000 in contanti</strong>");
    expect(html).toContain("$20.000 di overhead");
  });

  test("la formula in linea di Studio si disegna ancora con KaTeX", () => {
    const html = render("La formula è $I = \\frac{9d}{4}$ in linea.");
    expect(html).toContain("katex");
    expect(html).not.toContain("katex-error");
  });
});
