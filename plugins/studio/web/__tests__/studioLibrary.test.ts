import { describe, expect, test } from "bun:test";
import type { ArtifactDto } from "@fuegolab/shared/artifacts";
import {
  artifactTagOptions,
  filterArtifacts,
  folderOf,
  formatArtifactDate,
  groupArtifactsByFolder,
  sortArtifacts,
} from "@/core/artifacts/group";

/**
 * La libreria degli artefatti per Studio (ticket 207): gli stessi DTO che lo scenario
 * end-to-end produce (`plugins/studio/server/__tests__/studioE2E.test.ts`) — lezioni in
 * `studio/<materia>/NN-slug.md` con titolo, data, tag, stato e `order` presi dal
 * frontmatter — passano dalle regole pure della superficie Artefatti (ticket 202):
 * raggruppamento sotto la cartella, filtro per tag/stato, ordine per `order`.
 */

function lezione(
  id: string,
  overrides: Partial<ArtifactDto> & { path: string; date: string },
): ArtifactDto {
  return {
    id,
    instanceId: "inst-studio-user-a",
    appId: "studio",
    kind: "md",
    title: `Lezione ${id}`,
    createdByKind: "agent",
    createdBy: "insegnante",
    chatId: "chat-studio",
    createdAt: overrides.date,
    updatedAt: overrides.date,
    tags: [],
    status: "bozza",
    order: null,
    frontmatter: {},
    ...overrides,
  };
}

/** Le quattro lezioni dello scenario: due di `reti` (dall'Insegnante), due importate. */
const LEZIONI: ArtifactDto[] = [
  lezione("tcp", {
    path: "studio/reti/01-tcp-udp.md",
    title: "TCP e UDP",
    date: "2026-12-16T00:00:00.000Z",
    tags: ["reti", "protocolli"],
    status: "bozza",
    order: 1,
  }),
  lezione("http", {
    path: "studio/reti/02-http.md",
    title: "HTTP",
    date: "2026-12-17T00:00:00.000Z",
    tags: ["reti"],
    status: "bozza",
    order: 2,
  }),
  lezione("nomi", {
    path: "studio/00-python-base/01-nomi.md",
    title: "Nomi, oggetti e mutabilità in Python",
    date: "2026-12-01T00:00:00.000Z",
    tags: ["python-base"],
    status: "pubblicata",
    order: 1,
    createdByKind: "user",
    createdBy: "user-a",
    chatId: null,
  }),
  lezione("tipi", {
    path: "studio/00-python-base/02-tipi.md",
    title: "Tipi e contratti",
    date: "2026-12-01T00:00:00.000Z",
    tags: ["python-base"],
    status: "pubblicata",
    order: 2,
    createdByKind: "user",
    createdBy: "user-a",
    chatId: null,
  }),
];

describe("Studio nella superficie Artefatti: raggruppamento per cartella", () => {
  test("una cartella per materia, in ordine, con le lezioni ordinate per `order`", () => {
    const gruppi = groupArtifactsByFolder(LEZIONI, { by: "order", dir: "asc" });
    expect(gruppi.map((gruppo) => gruppo.key)).toEqual([
      "studio/00-python-base",
      "studio/reti",
    ]);
    expect(gruppi.map((gruppo) => gruppo.label)).toEqual([
      "studio/00-python-base",
      "studio/reti",
    ]);
    expect(gruppi[0]!.artifacts.map((a) => a.path)).toEqual([
      "studio/00-python-base/01-nomi.md",
      "studio/00-python-base/02-tipi.md",
    ]);
    expect(gruppi[1]!.artifacts.map((a) => a.path)).toEqual([
      "studio/reti/01-tcp-udp.md",
      "studio/reti/02-http.md",
    ]);
  });

  test("il gruppo di una lezione è la sua cartella (`studio/<materia>`)", () => {
    expect(folderOf(LEZIONI[0]!)).toBe("studio/reti");
    expect(folderOf(LEZIONI[2]!)).toBe("studio/00-python-base");
  });

  test("senza ordinamento esplicito dentro il gruppo vale la data del frontmatter", () => {
    const gruppi = groupArtifactsByFolder(LEZIONI);
    const reti = gruppi.find((gruppo) => gruppo.key === "studio/reti")!;
    // La data del documento: HTTP (17 dicembre) prima di TCP e UDP (16 dicembre).
    expect(reti.artifacts.map((a) => a.title)).toEqual(["HTTP", "TCP e UDP"]);
  });
});

describe("Studio nella superficie Artefatti: filtri per proprietà", () => {
  test("per tag: la materia (`reti`) e l'argomento (`protocolli`)", () => {
    expect(filterArtifacts(LEZIONI, { tags: ["reti"] }).map((a) => a.path)).toEqual([
      "studio/reti/01-tcp-udp.md",
      "studio/reti/02-http.md",
    ]);
    expect(filterArtifacts(LEZIONI, { tags: ["protocolli"] }).map((a) => a.path)).toEqual([
      "studio/reti/01-tcp-udp.md",
    ]);
    // Con più tag il documento deve averli tutti.
    expect(filterArtifacts(LEZIONI, { tags: ["reti", "protocolli"] })).toHaveLength(1);
    expect(filterArtifacts(LEZIONI, { tags: ["reti", "python-base"] })).toEqual([]);
  });

  test("per stato: le bozze dell'Insegnante e le pubblicate del corpus", () => {
    expect(filterArtifacts(LEZIONI, { status: "bozza" }).map((a) => a.title)).toEqual([
      "TCP e UDP",
      "HTTP",
    ]);
    expect(filterArtifacts(LEZIONI, { status: "pubblicata" })).toHaveLength(2);
    expect(
      filterArtifacts(LEZIONI, { status: "pubblicata", tags: ["python-base"] }),
    ).toHaveLength(2);
  });

  test("i tag disponibili nella superficie sono quelli del frontmatter", () => {
    expect(artifactTagOptions(LEZIONI)).toEqual(["protocolli", "python-base", "reti"]);
  });
});

describe("Studio nella superficie Artefatti: ordine e data", () => {
  test("per `order`: le serie in fila, crescente o decrescente", () => {
    const reti = LEZIONI.filter((a) => folderOf(a) === "studio/reti");
    expect(sortArtifacts(reti, { by: "order" }).map((a) => a.title)).toEqual([
      "TCP e UDP",
      "HTTP",
    ]);
    expect(
      sortArtifacts(reti, { by: "order", dir: "desc" }).map((a) => a.title),
    ).toEqual(["HTTP", "TCP e UDP"]);
  });

  test("per data del documento (default): la lezione più recente prima", () => {
    expect(sortArtifacts(LEZIONI, { by: "date" }).map((a) => a.title)).toEqual([
      "HTTP",
      "TCP e UDP",
      "Nomi, oggetti e mutabilità in Python",
      "Tipi e contratti",
    ]);
  });

  test("la data mostrata è quella del frontmatter, non l'istante del salvataggio", () => {
    expect(formatArtifactDate(LEZIONI[0]!)).toBe("16 dicembre 2026");
    expect(formatArtifactDate(LEZIONI[2]!)).toBe("1 dicembre 2026");
  });
});
