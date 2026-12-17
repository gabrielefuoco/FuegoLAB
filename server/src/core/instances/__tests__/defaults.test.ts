import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "bun:test";
import {
  DEFAULT_INSTANCE_DEFINITIONS,
  defaultInstanceForApp,
  defaultInstanceId,
} from "../defaults";

const REPO_ROOT = path.resolve(import.meta.dir, "..", "..", "..", "..", "..");

function manifest(plugin: string): string {
  return fs.readFileSync(
    path.join(REPO_ROOT, "plugins", plugin, "web", "manifest.ts"),
    "utf8",
  );
}

describe("istanze di default dichiarate dalle app", () => {
  test("Libri e Fitness le dichiarano nel manifest; le app senza default no", () => {
    expect(manifest("books")).toContain('defaultInstanceName: "La mia libreria"');
    expect(manifest("fitness")).toContain('defaultInstanceName: "Palestra"');
    // Files (e le app nuove Viaggi/Studio) non dichiarano un'istanza di default.
    expect(manifest("files")).not.toContain("defaultInstanceName");
  });

  test("il catalogo server usa gli stessi nomi e gli agenti del manifest", () => {
    expect(defaultInstanceForApp("books")).toMatchObject({
      name: "La mia libreria",
      agents: [{ agentId: "librarian", sort: 0 }],
    });
    expect(defaultInstanceForApp("fitness")).toMatchObject({
      name: "Palestra",
      agents: [
        { agentId: "gym-coach", sort: 0 },
        { agentId: "dietitian", sort: 1 },
      ],
    });
    expect(manifest("briefing")).toContain('defaultInstanceName: "Il mio briefing"');
    expect(manifest("media")).toContain('defaultInstanceName: "I miei media"');
    expect(defaultInstanceForApp("briefing")).toMatchObject({
      name: "Il mio briefing",
      agents: [{ agentId: "curator", sort: 0 }],
    });
    expect(defaultInstanceForApp("media")).toMatchObject({
      name: "I miei media",
      agents: [
        { agentId: "curator", sort: 0 },
        { agentId: "video", sort: 1 },
      ],
    });
    expect(defaultInstanceForApp("files")).toBeUndefined();
    expect(defaultInstanceForApp("viaggi")).toBeUndefined();
    expect(defaultInstanceForApp("studio")).toBeUndefined();
    expect(DEFAULT_INSTANCE_DEFINITIONS.map((d) => d.appId)).toEqual([
      "books",
      "fitness",
      "briefing",
      "media",
    ]);
  });

  test("l'id dell'istanza di default è deterministico e compatibile con la migration", () => {
    expect(defaultInstanceId("books", "user-a")).toBe("inst-books-user-a");
  });
});
