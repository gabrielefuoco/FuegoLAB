import { describe, expect, test } from "bun:test";
import type { ArtifactDto } from "@fuegolab/shared/artifacts";
import { artifactFileName } from "../download";
import { formatArtifactDay, groupArtifactsByDate } from "../group";

/**
 * La superficie Artefatti li elenca **per data** (ticket 183): raggruppamento, ordine ed
 * etichette sono regole pure, provate qui senza montare niente.
 */

function artefatto(id: string, updatedAt: Date): ArtifactDto {
  return {
    id,
    instanceId: "inst-1",
    appId: "briefing",
    path: `briefings/${id}.md`,
    kind: "md",
    title: `Artefatto ${id}`,
    createdByKind: "agent",
    createdBy: "curatore",
    chatId: null,
    createdAt: updatedAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
  };
}

describe("groupArtifactsByDate", () => {
  const now = new Date(2026, 11, 17, 12, 0, 0);

  test("un gruppo per giorno, il più recente in cima, oggi e ieri per nome", () => {
    const oggi = new Date(2026, 11, 17, 9, 0);
    const oggiPrima = new Date(2026, 11, 17, 8, 0);
    const ieri = new Date(2026, 11, 16, 22, 0);
    const vecchio = new Date(2026, 11, 1, 10, 0);
    const gruppi = groupArtifactsByDate(
      [
        artefatto("vecchio", vecchio),
        artefatto("oggi-1", oggi),
        artefatto("ieri", ieri),
        artefatto("oggi-2", oggiPrima),
      ],
      now,
    );

    expect(gruppi.map((g) => g.key)).toEqual(["2026-12-17", "2026-12-16", "2026-12-01"]);
    expect(gruppi.map((g) => g.label)).toEqual(["Oggi", "Ieri", "1 dicembre 2026"]);
    expect(gruppi[0]!.artifacts.map((a) => a.id)).toEqual(["oggi-1", "oggi-2"]);
    expect(gruppi[1]!.artifacts.map((a) => a.id)).toEqual(["ieri"]);
  });

  test("i gruppi vuoti non nascono e una lista vuota dà una lista vuota", () => {
    expect(groupArtifactsByDate([], now)).toEqual([]);
    const soloVecchio = groupArtifactsByDate(
      [artefatto("a", new Date(2020, 0, 2, 10, 0))],
      now,
    );
    expect(soloVecchio).toHaveLength(1);
    expect(soloVecchio[0]!.label).toBe("2 gennaio 2020");
  });
});

describe("download dell'artefatto", () => {
  test("il nome del file è l'ultimo segmento del path", () => {
    expect(artifactFileName("briefings/2026-12-16.md")).toBe("2026-12-16.md");
    expect(artifactFileName("report/index.html")).toBe("index.html");
    expect(artifactFileName("senza-cartelle.md")).toBe("senza-cartelle.md");
    expect(artifactFileName("")).toBe("artefatto");
  });

  test("la data si scrive in italiano", () => {
    expect(formatArtifactDay(new Date(2026, 11, 16))).toBe("16 dicembre 2026");
    expect(formatArtifactDay(new Date(2026, 0, 2))).toBe("2 gennaio 2026");
  });
});
