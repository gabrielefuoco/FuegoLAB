import { describe, expect, test } from "bun:test";
import { composeArtifactQuestion, quoteBlock, ARTIFACT_QUOTE_MAX } from "../askAgent";

/**
 * «Chiedi all'agente» da un artefatto (ticket 203): la funzione pura che compone il
 * messaggio — citazione + contesto (artefatto, sezione) + istruzione — provata qui senza
 * montare niente. Il comportamento del renderer (selezione → azione → bozza nel composer)
 * sta in `layout/__tests__/artifactsSurface.test.tsx`.
 */

const artefatto = { title: "La lezione sulle fonti", path: "lezioni/01-intro.md" };

describe("composeArtifactQuestion", () => {
  test("citazione, artefatto (titolo e path), sezione e istruzione", () => {
    const testo = composeArtifactQuestion({
      quote: "Il fatto sta nel nesso fra i due articoli.",
      artifact: artefatto,
      section: "Le fonti",
      instruction: "Spiega questo passaggio",
    });
    expect(testo).toBe(
      [
        "Spiega questo passaggio:",
        "",
        "> Il fatto sta nel nesso fra i due articoli.",
        "",
        "Artefatto: La lezione sulle fonti — lezioni/01-intro.md",
        "Sezione: Le fonti",
      ].join("\n"),
    );
  });

  test("senza sezione la riga «Sezione» non compare", () => {
    const testo = composeArtifactQuestion({
      quote: "Un passaggio.",
      artifact: artefatto,
      section: null,
      instruction: "Spiega questo passaggio",
    });
    expect(testo).not.toContain("Sezione:");
    expect(testo).toContain("Artefatto: La lezione sulle fonti — lezioni/01-intro.md");
  });

  test("una citazione su più righe è un blocco citazione, con le righe vuote come `>`", () => {
    const testo = composeArtifactQuestion({
      quote: "Prima riga\n\nSeconda riga",
      artifact: artefatto,
      section: "  Le   fonti ",
      instruction: "Spiega questo passaggio",
    });
    expect(testo).toContain("> Prima riga\n>\n> Seconda riga");
    // Gli spazi nella sezione si compattano.
    expect(testo).toContain("Sezione: Le fonti");
  });

  test("una citazione lunghissima si tronca: un messaggio, non un documento", () => {
    const lunga = "parola ".repeat(400).trim();
    const blocco = quoteBlock(lunga);
    expect(lunga.length > ARTIFACT_QUOTE_MAX).toBe(true);
    expect(blocco.length < ARTIFACT_QUOTE_MAX + 20).toBe(true);
    expect(blocco.endsWith("…")).toBe(true);

    const testo = composeArtifactQuestion({
      quote: lunga,
      artifact: artefatto,
      section: "Le fonti",
      instruction: "Spiega questo passaggio",
    });
    expect(testo.startsWith("Spiega questo passaggio:\n\n> parola")).toBe(true);
    expect(testo).toContain("Artefatto: La lezione sulle fonti");
  });

  test("l'istruzione non raddoppia i due punti e una citazione vuota non lascia un blocco vuoto", () => {
    expect(
      composeArtifactQuestion({
        quote: "   ",
        artifact: artefatto,
        section: null,
        instruction: "Spiega questo passaggio:",
      }),
    ).toBe(
      ["Spiega questo passaggio:", "", "Artefatto: La lezione sulle fonti — lezioni/01-intro.md"].join(
        "\n",
      ),
    );
  });

  test("senza sezione e senza titolo resta il path: il contesto minimo non si perde", () => {
    const testo = composeArtifactQuestion({
      quote: "Un passaggio.",
      artifact: { title: "", path: "note.md" },
      section: null,
      instruction: "Chiedi all'agente su questo passaggio",
    });
    expect(testo).toContain("Artefatto: note.md");
  });

  test("la citazione è testo, non un puntatore: nessun id o percorso di file nel blocco", () => {
    const testo = composeArtifactQuestion({
      quote: "Un passaggio.",
      artifact: artefatto,
      section: "Le fonti",
      instruction: "Spiega questo passaggio",
    });
    const blocco = testo.split("\n\n")[1]!;
    expect(blocco).toBe("> Un passaggio.");
  });
});
