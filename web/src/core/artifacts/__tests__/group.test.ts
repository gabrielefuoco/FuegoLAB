import { describe, expect, test } from "bun:test";
import type { ArtifactDto } from "@fuegolab/shared/artifacts";
import { artifactFileName } from "../download";
import {
  artifactFolderOptions,
  artifactReadingTime,
  artifactTagOptions,
  filterArtifacts,
  folderLabel,
  folderOf,
  formatArtifactDate,
  formatArtifactDay,
  groupArtifactsByFolder,
  sortArtifacts,
} from "../group";

/**
 * La libreria degli artefatti (ticket 202): cartelle, filtri per proprietà, ordinamento.
 * Regole pure, provate qui senza montare niente.
 */

function artefatto(
  id: string,
  overrides: Partial<ArtifactDto> & { date?: string } = {},
): ArtifactDto {
  const date = overrides.date ?? "2026-12-16T10:00:00.000Z";
  return {
    id,
    instanceId: "inst-1",
    appId: "studio",
    path: `lezioni/${id}.md`,
    kind: "md",
    title: `Artefatto ${id}`,
    createdByKind: "agent",
    createdBy: "tutor",
    chatId: null,
    createdAt: date,
    updatedAt: date,
    date,
    tags: [],
    status: null,
    order: null,
    frontmatter: {},
    ...overrides,
  };
}

describe("la cartella dal path", () => {
  test("i segmenti meno il nome del file, in radice è vuota", () => {
    expect(folderOf(artefatto("a", { path: "briefings/2026-12-16.md" }))).toBe("briefings");
    expect(folderOf(artefatto("a", { path: "studio/lezioni/01.md" }))).toBe("studio/lezioni");
    expect(folderOf(artefatto("a", { path: "note.md" }))).toBe("");
  });

  test("il nome del file da scaricare resta quello del path", () => {
    expect(artifactFileName("lezioni/01-intro.md")).toBe("01-intro.md");
  });
});

describe("groupArtifactsByFolder", () => {
  test("raggruppa per cartella: cartelle in ordine, la radice in fondo", () => {
    const gruppi = groupArtifactsByFolder([
      artefatto("r", { path: "note.md", title: "Nota in radice" }),
      artefatto("l1", { path: "lezioni/01.md", title: "Prima" }),
      artefatto("b1", { path: "briefings/2026-12-16.md", title: "Briefing" }),
      artefatto("l2", { path: "lezioni/02.md", title: "Seconda" }),
      artefatto("sub", { path: "lezioni/extra/approfondimento.md", title: "Approfondimento" }),
    ]);
    expect(gruppi.map((g) => g.key)).toEqual(["briefings", "lezioni", "lezioni/extra", ""]);
    expect(gruppi.map((g) => g.label)).toEqual([
      "Briefings",
      "Lezioni",
      "Extra",
      "Senza cartella",
    ]);
    expect(gruppi[1]!.artifacts.map((a) => a.title).sort()).toEqual(["Prima", "Seconda"]);
  });

  test("folderLabel rende leggibile il nome della cartella", () => {
    expect(folderLabel("")).toBe("Senza cartella");
    expect(folderLabel("studio/reti")).toBe("Reti");
    expect(folderLabel("studio/00-python-base")).toBe("Python base");
    expect(folderLabel("briefings/")).toBe("Briefings");
    expect(folderLabel("note_di_viaggio")).toBe("Note di viaggio");
  });

  test("artifactFolderOptions restituisce cartelle uniche ordinate con conteggio", () => {
    const opts = artifactFolderOptions([
      artefatto("r", { path: "note.md" }),
      artefatto("a", { path: "studio/reti/01.md" }),
      artefatto("b", { path: "studio/reti/02.md" }),
      artefatto("c", { path: "studio/00-python-base/01.md" }),
    ]);
    expect(opts).toEqual([
      { key: "studio/00-python-base", label: "Python base", count: 1 },
      { key: "studio/reti", label: "Reti", count: 2 },
      { key: "", label: "Senza cartella", count: 1 },
    ]);
  });

  test("artifactReadingTime legge la durata dal frontmatter quando presente", () => {
    expect(artifactReadingTime(artefatto("a", { frontmatter: { readingTime: 5 } }))).toBe(
      "5 min",
    );
    expect(artifactReadingTime(artefatto("b", { frontmatter: { durata: "8 min" } }))).toBe(
      "8 min",
    );
    expect(artifactReadingTime(artefatto("c", { frontmatter: {} }))).toBeNull();
  });

  test("i gruppi vuoti non nascono e una lista vuota dà una lista vuota", () => {
    expect(groupArtifactsByFolder([])).toEqual([]);
    const uno = groupArtifactsByFolder([artefatto("a", { path: "note.md" })]);
    expect(uno).toHaveLength(1);
    expect(uno[0]!.key).toBe("");
  });

  test("dentro il gruppo si ordina con lo stesso ordinamento scelto", () => {
    const gruppi = groupArtifactsByFolder(
      [
        artefatto("a", { path: "lezioni/a.md", date: "2026-12-01T00:00:00.000Z" }),
        artefatto("b", { path: "lezioni/b.md", date: "2026-12-03T00:00:00.000Z" }),
        artefatto("c", { path: "lezioni/c.md", date: "2026-12-02T00:00:00.000Z" }),
      ],
      { by: "date" },
    );
    expect(gruppi[0]!.artifacts.map((a) => a.id)).toEqual(["b", "c", "a"]);
  });
});

describe("filterArtifacts: per proprietà", () => {
  const lista = [
    artefatto("a", { status: "pubblicata", tags: ["studio", "ia"] }),
    artefatto("b", { status: "bozza", tags: ["studio"] }),
    artefatto("c", { status: null, tags: [] }),
  ];

  test("per status", () => {
    expect(filterArtifacts(lista, { status: "bozza" }).map((a) => a.id)).toEqual(["b"]);
    expect(filterArtifacts(lista, { status: "pubblicata" }).map((a) => a.id)).toEqual(["a"]);
    expect(filterArtifacts(lista, { status: null }).map((a) => a.id)).toEqual(["a", "b", "c"]);
  });

  test("per tag: con più tag il documento deve averli tutti", () => {
    expect(filterArtifacts(lista, { tags: ["studio"] }).map((a) => a.id)).toEqual(["a", "b"]);
    expect(filterArtifacts(lista, { tags: ["studio", "ia"] }).map((a) => a.id)).toEqual(["a"]);
    expect(filterArtifacts(lista, { tags: ["inesistente"] })).toEqual([]);
  });

  test("status e tag insieme, e nessun filtro = lista intera", () => {
    expect(filterArtifacts(lista, { status: "bozza", tags: ["studio"] }).map((a) => a.id)).toEqual([
      "b",
    ]);
    expect(filterArtifacts(lista, {})).toHaveLength(3);
    expect(filterArtifacts(lista)).toHaveLength(3);
  });

  test("i tag disponibili sono l'unione, ordinata e senza doppioni", () => {
    expect(artifactTagOptions(lista)).toEqual(["ia", "studio"]);
  });
});

describe("sortArtifacts", () => {
  test("per data del documento: il più recente prima (o il contrario)", () => {
    const lista = [
      artefatto("vecchio", { date: "2026-12-01T00:00:00.000Z" }),
      artefatto("nuovo", { date: "2026-12-16T00:00:00.000Z" }),
      artefatto("medio", { date: "2026-12-10T00:00:00.000Z" }),
    ];
    expect(sortArtifacts(lista, { by: "date" }).map((a) => a.id)).toEqual([
      "nuovo",
      "medio",
      "vecchio",
    ]);
    expect(sortArtifacts(lista, { by: "date", dir: "asc" }).map((a) => a.id)).toEqual([
      "vecchio",
      "medio",
      "nuovo",
    ]);
  });

  test("per order: le serie in fila, e chi non ha un order va in fondo per data", () => {
    const lista = [
      artefatto("terza", { order: 3, date: "2026-12-03T00:00:00.000Z" }),
      artefatto("senza-1", { order: null, date: "2026-12-01T00:00:00.000Z" }),
      artefatto("prima", { order: 1, date: "2026-12-01T00:00:00.000Z" }),
      artefatto("senza-2", { order: null, date: "2026-12-16T00:00:00.000Z" }),
      artefatto("seconda", { order: 2, date: "2026-12-02T00:00:00.000Z" }),
    ];
    expect(sortArtifacts(lista, { by: "order" }).map((a) => a.id)).toEqual([
      "prima",
      "seconda",
      "terza",
      "senza-2",
      "senza-1",
    ]);
  });

  test("non muta la lista ricevuta e a parità ordina per titolo", () => {
    const lista = [
      artefatto("b", { title: "Beta", date: "2026-12-01T00:00:00.000Z" }),
      artefatto("a", { title: "Alfa", date: "2026-12-01T00:00:00.000Z" }),
    ];
    const ordinata = sortArtifacts(lista, { by: "date" });
    expect(ordinata.map((x) => x.title)).toEqual(["Alfa", "Beta"]);
    expect(lista.map((x) => x.id)).toEqual(["b", "a"]);
  });
});

describe("formattazione delle date", () => {
  test("formatArtifactDay resta quella di sempre", () => {
    expect(formatArtifactDay(new Date(2026, 11, 16, 10, 0))).toBe("16 dicembre 2026");
  });

  test("formatArtifactDate legge la data del documento, e tollera una data storta", () => {
    expect(formatArtifactDate(artefatto("a", { date: "2026-12-01T00:00:00.000Z" }))).toBe(
      "1 dicembre 2026",
    );
    expect(formatArtifactDate(artefatto("a", { date: "non-una-data" }))).toBe("non-una-data");
  });
});
