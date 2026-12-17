import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Markdown } from "../Markdown";
import { parseYouTubeId } from "../youtube";

function render(source: string): string {
  return renderToStaticMarkup(createElement(Markdown, { source }));
}

describe("youtube: parsing URL", () => {
  test("riconosce watch, youtu.be, shorts, embed, live e l'id nudo", () => {
    const id = "dQw4w9WgXcQ";
    expect(parseYouTubeId(`https://www.youtube.com/watch?v=${id}`)).toBe(id);
    expect(parseYouTubeId(`https://youtube.com/watch?v=${id}&t=42s`)).toBe(id);
    expect(parseYouTubeId(`https://youtu.be/${id}`)).toBe(id);
    expect(parseYouTubeId(`https://www.youtube.com/shorts/${id}`)).toBe(id);
    expect(parseYouTubeId(`https://www.youtube.com/embed/${id}`)).toBe(id);
    expect(parseYouTubeId(`https://m.youtube.com/live/${id}`)).toBe(id);
    expect(parseYouTubeId(`https://music.youtube.com/watch?v=${id}`)).toBe(id);
    expect(parseYouTubeId(id)).toBe(id);
  });

  test("rifiuta host e id non YouTube", () => {
    expect(parseYouTubeId("https://example.com/watch?v=dQw4w9WgXcQ")).toBeNull();
    expect(parseYouTubeId("https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ")).toBeNull();
    expect(parseYouTubeId("https://www.youtube.com/watch?v=short")).toBeNull();
    expect(parseYouTubeId("javascript:alert(1)")).toBeNull();
    expect(parseYouTubeId("not a url")).toBeNull();
  });
});

describe("Markdown ricco: HTML sanificato", () => {
  test("rimuove script, on* e javascript: ma lascia l'HTML innocuo", () => {
    const source = [
      '<div class="callout" onclick="alert(1)">',
      "<strong>ciao</strong>",
      "<script>window.__xss = 1</script>",
      '<a href="javascript:alert(2)" onmouseover="alert(3)">link</a>',
      '<img src="https://example.com/foto.png" onerror="alert(4)" alt="foto">',
      "</div>",
      "",
      "<details><summary>Approfondisci</summary><p>Testo <mark>evidenziato</mark>.</p></details>",
    ].join("\n");

    const html = render(source);

    expect(html.includes("<script")).toBe(false);
    expect(html.includes("window.__xss")).toBe(false);
    expect(html.includes("onclick")).toBe(false);
    expect(html.includes("onmouseover")).toBe(false);
    expect(html.includes("onerror")).toBe(false);
    expect(html.includes("javascript:")).toBe(false);
    expect(html.includes("<strong>ciao</strong>")).toBe(true);
    expect(html.includes("<details>")).toBe(true);
    expect(html.includes("<summary>Approfondisci</summary>")).toBe(true);
    expect(html.includes("<mark>evidenziato</mark>")).toBe(true);
    expect(html.includes('src="https://example.com/foto.png"')).toBe(true);
  });

  test("una fence ```html passa dallo stesso percorso di sanificazione", () => {
    const source = [
      "```html",
      '<section class="nota"><p>Paragrafo <em>sicuro</em></p>',
      "<script>alert('xss')</script>",
      '<iframe src="https://evil.example/"></iframe>',
      "</section>",
      "```",
    ].join("\n");

    const html = render(source);
    expect(html.includes("Paragrafo <em>sicuro</em>")).toBe(true);
    expect(html.includes("<script")).toBe(false);
    expect(html.includes("alert('xss')")).toBe(false);
    expect(html.includes("<iframe")).toBe(false);
    expect(html.includes("evil.example")).toBe(false);
  });
});

describe("Markdown ricco: mermaid", () => {
  test("la fence ```mermaid diventa un diagramma (sorgente in attesa del caricamento lazy)", () => {
    const source = [
      "Prima del diagramma.",
      "",
      "```mermaid",
      "graph TD",
      "  A[Inizio] --> B[Fine]",
      "```",
    ].join("\n");

    const html = render(source);
    expect(html.includes("md-mermaid")).toBe(true);
    expect(html.includes('data-mermaid-state="loading"')).toBe(true);
    expect(html.includes("graph TD")).toBe(true);
    expect(html.includes("A[Inizio] --&gt; B[Fine]")).toBe(true);
    expect(html.includes("language-mermaid")).toBe(false);
    // La libreria è self-hosted: nessuno script iniettato in SSR.
    expect(html.includes("<script")).toBe(false);
  });

  test("una fence normale resta codice", () => {
    const html = render("```ts\nconst x = 1;\n```");
    expect(html.includes("language-ts")).toBe(true);
    expect(html.includes("md-mermaid")).toBe(false);
  });
});

describe("Markdown ricco: YouTube lazy", () => {
  test("un link YouTube da solo su una riga diventa una facciata, senza iframe", () => {
    const html = render("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    expect(html.includes('data-youtube-id="dQw4w9WgXcQ"')).toBe(true);
    expect(html.includes("md-youtube-facade")).toBe(true);
    expect(html.includes("<button")).toBe(true);
    expect(html.includes("i.ytimg.com/vi/dQw4w9WgXcQ")).toBe(true);
    expect(html.includes("<iframe")).toBe(false);
  });

  test("anche una fence ```youtube produce la facciata lazy", () => {
    const html = render("```youtube\nhttps://youtu.be/dQw4w9WgXcQ\n```");
    expect(html.includes('data-youtube-id="dQw4w9WgXcQ"')).toBe(true);
    expect(html.includes("<iframe")).toBe(false);
  });

  test("un link YouTube dentro una frase resta un link normale", () => {
    const html = render("Guarda https://www.youtube.com/watch?v=dQw4w9WgXcQ per ridere.");
    expect(html.includes("data-youtube-id")).toBe(false);
    expect(html.includes('href="https://www.youtube.com/watch?v=dQw4w9WgXcQ"')).toBe(true);
  });
});

describe("Markdown ricco: anteprima link (fallback)", () => {
  test("un link esterno da solo resta il link, senza preview finché il server non risponde", () => {
    const html = render("https://example.com/articolo");
    expect(html.includes('href="https://example.com/articolo"')).toBe(true);
    expect(html.includes("md-link-standalone")).toBe(true);
    expect(html.includes("md-link-preview")).toBe(false);
  });

  test("un link inline dentro la prosa non chiede l'anteprima", () => {
    const html = render("Leggi [questo articolo](https://example.com/articolo) oggi.");
    expect(html.includes("md-link-standalone")).toBe(false);
    expect(html.includes("<p>Leggi <a")).toBe(true);
  });
});
