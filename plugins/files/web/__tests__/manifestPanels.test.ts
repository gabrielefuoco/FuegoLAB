import { describe, expect, test } from "bun:test";
import { filesManifest } from "../manifest";

describe("manifest web File: il pannello dell'agente `file-editor` (ticket 208)", () => {
  test("dichiara il pannello dell'agente, con etichetta «File» e il suo componente", () => {
    const editor = filesManifest.agents.find((agent) => agent.id === "file-editor");
    expect(editor).toBeDefined();
    expect(editor!.panel?.label).toBe("File");
    expect(editor!.panel?.component).toBeDefined();
    // Il pannello è una cosa dell'app: la pillola Chat/Pannello lo mostra.
    expect(filesManifest.hasPanel).toBe(true);
  });

  test("l'agente resta l'editor con il workspace (la riga «File, skill e artefatti» ha senso)", () => {
    const editor = filesManifest.agents.find((agent) => agent.id === "file-editor")!;
    expect(editor.workspace).toBe(true);
    expect(editor.name).toBe("File editor");
  });
});
