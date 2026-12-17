import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  artifactFolder,
  hasArtifactFrontmatter,
  stripArtifactFrontmatter,
} from "@fuegolab/shared/artifacts";
import {
  InvalidArtifactFrontmatterError,
  parseArtifactDate,
  parseArtifactFrontmatter,
  parseArtifactOrder,
  parseArtifactStatus,
  parseArtifactTags,
  resolveArtifactProperties,
} from "../frontmatter";

/**
 * Le proprietà degli artefatti (ticket 202): il frontmatter YAML in testa al file.
 *
 * Cosa deve restare vero:
 * - le cinque standard (`title`, `date`, `tags`, `status`, `order`) si leggono dal file;
 * - le proprietà mancanti non inventano niente (e i default li mette chi registra);
 * - niente frontmatter è un caso normale, non un errore;
 * - YAML rotto (o un blocco mai chiuso) è un errore **chiaro**, e non nasce nessuna riga;
 * - le proprietà delle app restano nel frontmatter grezzo.
 */

function documento(yaml: string, body = "# Titolo\n\nTesto."): string {
  return `---\n${yaml}\n---\n${body}`;
}

describe("parseArtifactFrontmatter: le cinque proprietà standard", () => {
  test("legge title, date, tags, status, order", () => {
    const parsed = parseArtifactFrontmatter(
      documento(
        [
          'title: "La lezione sulle fonti"',
          "date: 2026-12-16",
          "tags: [studio, ia, ripasso]",
          "status: bozza",
          "order: 3",
        ].join("\n"),
        "# Un altro titolo\n\nCorpo.",
      ),
    );
    expect(parsed.present).toBe(true);
    expect(parsed.properties.title).toBe("La lezione sulle fonti");
    expect(parsed.properties.date?.toISOString()).toBe("2026-12-16T00:00:00.000Z");
    expect(parsed.properties.tags).toEqual(["studio", "ia", "ripasso"]);
    expect(parsed.properties.status).toBe("bozza");
    expect(parsed.properties.order).toBe(3);
    expect(parsed.body.trim()).toBe("# Un altro titolo\n\nCorpo.");
  });

  test("le proprietà mancanti restano vuote: niente valori inventati", () => {
    const parsed = parseArtifactFrontmatter(documento("tags: [uno]"));
    expect(parsed.properties.title).toBeNull();
    expect(parsed.properties.date).toBeNull();
    expect(parsed.properties.status).toBeNull();
    expect(parsed.properties.order).toBeNull();
    expect(parsed.properties.tags).toEqual(["uno"]);
  });

  test("un blocco vuoto è un frontmatter senza proprietà", () => {
    const parsed = parseArtifactFrontmatter("---\n---\n# Titolo\n");
    expect(parsed.present).toBe(true);
    expect(parsed.properties).toEqual({
      title: null,
      date: null,
      tags: [],
      status: null,
      order: null,
      raw: {},
    });
    expect(parsed.body).toBe("# Titolo\n");
  });

  test("le proprietà delle app restano nel frontmatter grezzo", () => {
    const parsed = parseArtifactFrontmatter(
      documento(["title: Lezione", "corso: diritto", "difficolta: 3", "extra: { a: 1 }"].join("\n")),
    );
    expect(parsed.properties.raw).toEqual({
      title: "Lezione",
      corso: "diritto",
      difficolta: 3,
      extra: { a: 1 },
    });
  });

  test("un timestamp YAML resta una stringa JSON-safe nel frontmatter grezzo", () => {
    const parsed = parseArtifactFrontmatter(documento("quando: 2026-12-16T10:00:00Z"));
    expect(parsed.properties.raw.quando).toBe("2026-12-16T10:00:00Z");
    // `quando` non è una proprietà standard: resta solo nel grezzo.
    expect(parsed.properties.date).toBeNull();
  });
});

describe("parseArtifactFrontmatter: frontmatter assente o rotto", () => {
  test("senza frontmatter il documento resta intero e senza proprietà", () => {
    const source = "# Solo markdown\n\n---\n\nUn separatore a metà non è frontmatter.";
    const parsed = parseArtifactFrontmatter(source);
    expect(parsed.present).toBe(false);
    expect(parsed.body).toBe(source);
    expect(parsed.properties.tags).toEqual([]);
    expect(parsed.properties.title).toBeNull();
  });

  test("un blocco aperto e mai chiuso è un errore che dice cosa manca", () => {
    expect(() => parseArtifactFrontmatter("---\ntitle: Senza chiusura\n\n# Titolo")).toThrow(
      InvalidArtifactFrontmatterError,
    );
    try {
      parseArtifactFrontmatter("---\ntitle: Senza chiusura\n");
    } catch (error) {
      expect((error as Error).message).toContain("non si chiude");
    }
  });

  test("YAML invalido è un errore chiaro, non un'eccezione del parser", () => {
    expect(() => parseArtifactFrontmatter(documento("tags: [uno, due"))).toThrow(
      InvalidArtifactFrontmatterError,
    );
    try {
      parseArtifactFrontmatter(documento("tags: [uno, due"));
    } catch (error) {
      expect(error).toBeInstanceOf(InvalidArtifactFrontmatterError);
      expect((error as Error).message).toContain("YAML non valido");
    }
  });

  test("un frontmatter che non è una mappa (stringa o lista) è rifiutato", () => {
    expect(() => parseArtifactFrontmatter(documento("solo una stringa"))).toThrow(
      InvalidArtifactFrontmatterError,
    );
    expect(() => parseArtifactFrontmatter(documento("- uno\n- due"))).toThrow(
      InvalidArtifactFrontmatterError,
    );
  });

  test("un frontmatter enorme è rifiutato senza leggerlo tutto", () => {
    const huge = `title: x\nnote: ${"a".repeat(40_000)}`;
    expect(() => parseArtifactFrontmatter(documento(huge))).toThrow(
      InvalidArtifactFrontmatterError,
    );
  });

  test("un BOM in testa non nasconde il frontmatter", () => {
    const parsed = parseArtifactFrontmatter(`\uFEFF---\ntitle: Con BOM\n---\n# Titolo`);
    expect(parsed.properties.title).toBe("Con BOM");
  });

  test("i fine riga CRLF vanno bene", () => {
    const parsed = parseArtifactFrontmatter("---\r\ntitle: CRLF\r\n---\r\n# Titolo\r\n");
    expect(parsed.properties.title).toBe("CRLF");
    expect(parsed.body).toBe("# Titolo\r\n");
  });
});

describe("le singole proprietà, tolleranti", () => {
  test("tags: lista, stringa separata da virgole, o un tag solo; ripuliti e unici", () => {
    expect(parseArtifactTags([" a ", "a", "", 3])).toEqual(["a", "3"]);
    expect(parseArtifactTags("studio, ia ,studio")).toEqual(["studio", "ia"]);
    expect(parseArtifactTags("studio")).toEqual(["studio"]);
    expect(parseArtifactTags(undefined)).toEqual([]);
    expect(parseArtifactTags({ no: "lista" })).toEqual([]);
  });

  test("status: solo bozza o pubblicata, senza badare alle maiuscole", () => {
    expect(parseArtifactStatus("bozza")).toBe("bozza");
    expect(parseArtifactStatus(" Pubblicata ")).toBe("pubblicata");
    expect(parseArtifactStatus("draft")).toBeNull();
    expect(parseArtifactStatus(1)).toBeNull();
  });

  test("order: numeri e stringhe numeriche, niente NaN né infiniti", () => {
    expect(parseArtifactOrder(2)).toBe(2);
    expect(parseArtifactOrder(-1.5)).toBe(-1.5);
    expect(parseArtifactOrder("3")).toBe(3);
    expect(parseArtifactOrder("1,5")).toBe(1.5);
    expect(parseArtifactOrder("primo")).toBeNull();
    expect(parseArtifactOrder(Number.POSITIVE_INFINITY)).toBeNull();
    expect(parseArtifactOrder(null)).toBeNull();
  });

  test("date: ISO, solo giorno, o niente", () => {
    expect(parseArtifactDate("2026-12-16")?.toISOString()).toBe("2026-12-16T00:00:00.000Z");
    expect(parseArtifactDate("2026-12-16T09:30:00Z")?.toISOString()).toBe(
      "2026-12-16T09:30:00.000Z",
    );
    expect(parseArtifactDate(new Date("2026-01-02T00:00:00Z"))?.toISOString()).toBe(
      "2026-01-02T00:00:00.000Z",
    );
    expect(parseArtifactDate("non è una data")).toBeNull();
    expect(parseArtifactDate("")).toBeNull();
    expect(parseArtifactDate(20261216)).toBeNull();
    expect(parseArtifactDate("3026-01-01")).toBeNull();
  });
});

describe("resolveArtifactProperties: dal file alla riga", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "artefatti-frontmatter-"));
  const now = new Date("2026-12-17T08:00:00.000Z");

  function file(name: string, content: string): string {
    const target = path.join(dir, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content, "utf8");
    return target;
  }

  test("titolo e data dal frontmatter", () => {
    const absolute = file(
      "lezioni/01.md",
      documento('title: "Prima lezione"\ndate: 2026-12-01\ntags: [studio]\nstatus: pubblicata\norder: 1'),
    );
    const resolved = resolveArtifactProperties({
      absolutePath: absolute,
      kind: "md",
      relativePath: "lezioni/01.md",
      now,
    });
    expect(resolved.title).toBe("Prima lezione");
    expect(resolved.date.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(resolved.tags).toEqual(["studio"]);
    expect(resolved.status).toBe("pubblicata");
    expect(resolved.order).toBe(1);
  });

  test("senza frontmatter: titolo dal primo H1, data da oggi, tags vuoti", () => {
    const absolute = file("briefings/2026-12-17.md", "# Il briefing di oggi\n\n- una notizia");
    const resolved = resolveArtifactProperties({
      absolutePath: absolute,
      kind: "md",
      relativePath: "briefings/2026-12-17.md",
      now,
    });
    expect(resolved.title).toBe("Il briefing di oggi");
    expect(resolved.date).toBe(now);
    expect(resolved.tags).toEqual([]);
    expect(resolved.status).toBeNull();
    expect(resolved.order).toBeNull();
    expect(resolved.raw).toEqual({});
  });

  test("un commento YAML con `#` non viene scambiato per il titolo H1", () => {
    const absolute = file(
      "note/a.md",
      documento("# questo è un commento YAML\ntags: [a]", "Corpo senza titolo."),
    );
    const resolved = resolveArtifactProperties({
      absolutePath: absolute,
      kind: "md",
      relativePath: "note/a.md",
      now,
    });
    // Niente title nel frontmatter, niente H1 nel corpo: resta il nome del file.
    expect(resolved.title).toBe("a");
  });

  test("il titolo passato a mano vince su quello del frontmatter", () => {
    const absolute = file("note/b.md", documento("title: Dal file", "# Dal corpo"));
    const resolved = resolveArtifactProperties({
      absolutePath: absolute,
      kind: "md",
      relativePath: "note/b.md",
      requestedTitle: "Scelto a mano",
      now,
    });
    expect(resolved.title).toBe("Scelto a mano");
  });

  test("una pagina HTML non ha frontmatter: titolo dal documento, data da oggi", () => {
    const absolute = file("report/index.html", "<html><head><title>Report</title></head></html>");
    const resolved = resolveArtifactProperties({
      absolutePath: absolute,
      kind: "html",
      relativePath: "report/index.html",
      now,
    });
    expect(resolved.title).toBe("Report");
    expect(resolved.date).toBe(now);
    expect(resolved.raw).toEqual({});
  });

  test("un frontmatter rotto lancia: chi registra non scrive nessuna riga", () => {
    const absolute = file("rotto/a.md", documento("tags: [senza chiusura"));
    expect(() =>
      resolveArtifactProperties({
        absolutePath: absolute,
        kind: "md",
        relativePath: "rotto/a.md",
        now,
      }),
    ).toThrow(InvalidArtifactFrontmatterError);
  });
});

describe("cartella e corpo senza frontmatter (shared)", () => {
  test("la cartella sono i segmenti del path meno il nome del file", () => {
    expect(artifactFolder("briefings/2026-12-16.md")).toBe("briefings");
    expect(artifactFolder("lezioni/01-intro.md")).toBe("lezioni");
    expect(artifactFolder("studio/lezioni/01-intro.md")).toBe("studio/lezioni");
    expect(artifactFolder("note.md")).toBe("");
    expect(artifactFolder("")).toBe("");
  });

  test("stripArtifactFrontmatter toglie il blocco, non il resto", () => {
    const source = "---\ntitle: X\n---\n\n# Titolo\n\nTesto";
    expect(stripArtifactFrontmatter(source)).toBe("\n# Titolo\n\nTesto");
    expect(hasArtifactFrontmatter(source)).toBe(true);
    const senza = "# Solo testo\n\n---\n\nAltro";
    expect(stripArtifactFrontmatter(senza)).toBe(senza);
    expect(hasArtifactFrontmatter(senza)).toBe(false);
    // Un blocco aperto e mai chiuso resta testo: non si mangia il documento.
    const aperto = "---\ntitle: rotto\n\n# Titolo";
    expect(stripArtifactFrontmatter(aperto)).toBe(aperto);
  });
});
