import { describe, expect, test } from "bun:test";
import { ACCENT_COLORS } from "../apps";
import type { PluginMeta } from "../plugin";
import { definePlugin, validatePlugin, validatePluginSet } from "../pluginValidation";

const good: PluginMeta = {
  id: "note",
  name: "Note",
  tagline: "Appunti e idee",
  basePath: "/note",
  accent: "blue",
  hasPanel: true,
  layout: "focus",
  frame: "core",
  capabilities: { tablePrefix: "note_", routePrefix: "/note" },
  agents: [{ id: "scribe", name: "Scriba", description: "Scrive note" }],
};

describe("contratto plugin", () => {
  test("un plugin conforme passa e viene restituito identico", () => {
    expect(validatePlugin(good)).toEqual([]);
    expect(definePlugin(good)).toBe(good);
  });

  test("ogni accento ammesso è valido", () => {
    for (const accent of ACCENT_COLORS) {
      expect(validatePlugin({ ...good, accent })).toEqual([]);
    }
  });

  test("accento inesistente viene rifiutato con l'elenco di quelli validi", () => {
    const problems = validatePlugin({ ...good, accent: "fucsia" });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("fucsia");
    expect(problems[0]).toContain("green");
  });

  test("id, basePath e slug degli agenti sono vincolati", () => {
    expect(validatePlugin({ ...good, id: "N" })).not.toEqual([]);
    expect(validatePlugin({ ...good, basePath: "note" })).not.toEqual([]);
    expect(validatePlugin({ ...good, basePath: "/altro" })).not.toEqual([]);
    expect(validatePlugin({ ...good, id: "note", basePath: "/note" })).toEqual([]);
  });

  test("layout e frame devono essere valori noti", () => {
    expect(validatePlugin({ ...good, layout: "floating" as never })).not.toEqual([]);
    expect(validatePlugin({ ...good, frame: "react" as never })).not.toEqual([]);
  });

  test("serve almeno un agente, con id univoci e campi pieni", () => {
    expect(validatePlugin({ ...good, agents: [] })).not.toEqual([]);
    const dup = validatePlugin({
      ...good,
      agents: [good.agents[0], good.agents[0]],
    });
    expect(dup.join(" ")).toContain("duplicato");
    const empty = validatePlugin({
      ...good,
      agents: [{ id: "scribe", name: "", description: "" }],
    });
    expect(empty).toHaveLength(2);
  });

  test("definePlugin elenca tutti i problemi insieme, non solo il primo", () => {
    expect(() =>
      definePlugin({ ...good, name: "", accent: "fucsia" }),
    ).toThrow(/manchente|mancante/);
    let message = "";
    try {
      definePlugin({ ...good, name: "", accent: "fucsia" });
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain("name");
    expect(message).toContain("fucsia");
  });

  test("due plugin non possono condividere id o percorso", () => {
    expect(validatePluginSet([good, { ...good, id: "note2", basePath: "/note" }])).not.toEqual([]);
    expect(validatePluginSet([good])).toEqual([]);
  });

  test("le capability sono obbligatorie e non possono essere vuote", () => {
    const missing = validatePlugin({ ...good, capabilities: undefined });
    expect(missing.join(" ")).toContain("capabilities");
    expect(
      validatePlugin({ ...good, capabilities: { tablePrefix: "  ", routePrefix: "/note" } }),
    ).not.toEqual([]);
    expect(
      validatePlugin({ ...good, capabilities: { tablePrefix: "note_", routePrefix: "" } }),
    ).not.toEqual([]);
  });

  test("il prefisso di rotta principale deve coincidere con l'id", () => {
    const problems = validatePlugin({
      ...good,
      capabilities: { tablePrefix: "note_", routePrefix: "/altro" },
    });
    expect(problems.join(" ")).toContain('deve essere "/note"');
  });

  test("le rotte secondarie sono ammesse (fitness monta /fitness, /gym, /diet)", () => {
    expect(
      validatePlugin({
        ...good,
        capabilities: { tablePrefix: "note_", routePrefix: ["/note", "/gym", "/diet"] },
      }),
    ).toEqual([]);
  });

  test("prefissi e dipendenze dichiarate non possono collidere o puntare al vuoto", () => {
    const clash = validatePluginSet([
      good,
      { ...good, id: "note2", basePath: "/note2", capabilities: good.capabilities },
    ]);
    expect(clash.join(" ")).toContain("duplicato");

    const danglingDep = validatePluginSet([
      { ...good, capabilities: { ...good.capabilities, crossReadDeps: ["ghost"] } },
    ]);
    expect(danglingDep.join(" ")).toContain("ghost");

    const selfDep = validatePlugin({
      ...good,
      capabilities: { ...good.capabilities, crossReadDeps: ["note"] },
    });
    expect(selfDep.join(" ")).toContain("plugin stesso");
  });

  test("le capability dichiarate dai plugin reali rispettano i vincoli", () => {
    // Esattamente le stesse regole con cui il core verifica i prefissi.
    const fitness = {
      ...good,
      id: "fitness",
      basePath: "/fitness",
      capabilities: {
        tablePrefix: ["fitness_", "workout", "food", "nutrition_"],
        routePrefix: ["/fitness", "/gym", "/diet"],
      },
    };
    expect(validatePlugin(fitness)).toEqual([]);
  });
});
