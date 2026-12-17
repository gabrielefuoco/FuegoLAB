import { describe, expect, test } from "bun:test";
import { studioManifest } from "../manifest";

/**
 * Manifest web di Studio (ticket 205): un'agente (l'Insegnante) e la sua skill, nessun
 * pannello. `definePlugin` ha già validato id, basePath, capability, accento e agenti.
 */
describe("manifest web di Studio", () => {
  test("è conforme, senza pannello, con l'istanza di default «Studio»", () => {
    expect(studioManifest.id).toBe("studio");
    expect(studioManifest.basePath).toBe("/studio");
    expect(studioManifest.hasPanel).toBe(false);
    expect(studioManifest.layout).toBe("focus");
    expect(studioManifest.frame).toBe("core");
    expect(studioManifest.defaultInstanceName).toBe("Studio");
    expect(studioManifest.capabilities.tablePrefix).toBe("studio_");
    expect(studioManifest.capabilities.routePrefix).toBe("/studio");
  });

  test("dichiara un solo agente, l'Insegnante, col workspace e i suoi starter", () => {
    expect(studioManifest.agents).toHaveLength(1);
    const insegnante = studioManifest.agents[0]!;
    expect(insegnante.id).toBe("insegnante");
    expect(insegnante.name).toBe("Insegnante");
    expect(insegnante.workspace).toBe(true);
    expect(insegnante.description).toContain("lezioni");
    expect((insegnante.starters ?? []).length >= 2).toBe(true);
  });
});
