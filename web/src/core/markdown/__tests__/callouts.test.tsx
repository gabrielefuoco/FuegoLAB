import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Markdown } from "../Markdown";

function render(source: string): string {
  return renderToStaticMarkup(createElement(Markdown, { source }));
}

describe("callout GitHub-style nei documenti", () => {
  test("> [!NOTE] diventa un callout con il marcatore tolto dal testo", () => {
    const html = render("> [!NOTE]\n> Il contenuto della nota.");
    expect(html).toContain("md-callout md-callout-note");
    expect(html).toContain("data-callout=\"note\"");
    expect(html).toContain("Il contenuto della nota.");
    expect(html).not.toContain("[!NOTE]");
    expect(html).not.toContain("<blockquote>");
  });

  test("i tipi importanti/attenzione/cautela/consiglio sono distinti", () => {
    for (const [marker, type] of [
      ["TIP", "tip"],
      ["IMPORTANT", "important"],
      ["WARNING", "warning"],
      ["CAUTION", "caution"],
    ] as const) {
      const html = render(`> [!${marker}]\n> Testo ${type}.`);
      expect(html).toContain(`md-callout-${type}`);
      expect(html).not.toContain(`[!${marker}]`);
    }
  });

  test("un blockquote normale resta un blockquote", () => {
    const html = render("> Solo una citazione.");
    expect(html).not.toContain("md-callout");
    expect(html).toContain("<blockquote>");
  });
});
