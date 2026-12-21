import { describe, expect, test } from "bun:test";
import { APP_CATEGORIES, type PluginMeta } from "../plugin";
import { resolveUi } from "../plugin";
import { definePlugin, validatePlugin, validatePluginSet } from "../pluginValidation";

const good: PluginMeta = {
  id: "note",
  name: "Note",
  tagline: "Appunti e idee",
  basePath: "/note",
  category: "strumenti",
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

  test("ogni categoria ammessa è valida", () => {
    for (const category of APP_CATEGORIES) {
      expect(validatePlugin({ ...good, category })).toEqual([]);
    }
  });

  test("categoria inesistente viene rifiutata con l'elenco di quelle valide", () => {
    const problems = validatePlugin({ ...good, category: "fucsia" as never });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("fucsia");
    expect(problems[0]).toContain("conoscenza");
  });

  test("una categoria mancante è un problema (D11: ogni app ne dichiara una)", () => {
    const { category: _category, ...senzaCategoria } = good;
    expect(validatePlugin(senzaCategoria)).not.toEqual([]);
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

  test("un agente può dichiarare un modello, e un valore vuoto o malformato viene rifiutato", () => {
    const scribe = good.agents[0]!;
    expect(
      validatePlugin({ ...good, agents: [{ ...scribe, model: "deepseek-v4.1-flash" }] }),
    ).toEqual([]);
    expect(
      validatePlugin({
        ...good,
        agents: [{ ...scribe, model: "opencode-go/deepseek-v4.1-flash" }],
      }),
    ).toEqual([]);
    expect(validatePlugin({ ...good, agents: [{ ...scribe, model: "" }] })).not.toEqual([]);
    expect(validatePlugin({ ...good, agents: [{ ...scribe, model: "   " }] })).not.toEqual([]);
    expect(
      validatePlugin({ ...good, agents: [{ ...scribe, model: "modello con spazi" }] }),
    ).not.toEqual([]);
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
      definePlugin({ ...good, name: "", category: "fucsia" as never }),
    ).toThrow(/manchente|mancante/);
    let message = "";
    try {
      definePlugin({ ...good, name: "", category: "fucsia" as never });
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

  test("defaultInstanceName è facoltativo ma, se c'è, deve essere un nome vero", () => {
    expect(validatePlugin({ ...good, defaultInstanceName: "La mia libreria" })).toEqual([]);
    expect(validatePlugin({ ...good })).toEqual([]);
    expect(validatePlugin({ ...good, defaultInstanceName: "" })).not.toEqual([]);
    expect(validatePlugin({ ...good, defaultInstanceName: "   " })).not.toEqual([]);
    expect(validatePlugin({ ...good, defaultInstanceName: 42 as never })).not.toEqual([]);
    expect(
      validatePlugin({ ...good, defaultInstanceName: "x".repeat(81) }),
    ).not.toEqual([]);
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

describe("la superficie generata è di default", () => {
  const base = {
    id: "studio",
    name: "Studio",
    tagline: "Appunti",
    basePath: "/studio",
    category: "conoscenza" as const,
    hasPanel: true,
    layout: "focus" as const,
    frame: "core" as const,
    capabilities: { tablePrefix: "studio", routePrefix: "/studio" } as PluginMeta["capabilities"],
  };

  test("un plugin con agente in workspace riceve ui senza dichiararla", () => {
    const plugin = definePlugin({
      ...base,
      agents: [{ id: "tutor", name: "Tutor", description: "Spiega", workspace: true }],
    });
    expect(plugin.capabilities.ui).toEqual({ library: "chat", preset: "minimal" });
  });

  test("senza workspace il default non si applica: nessuna skill da leggere", () => {
    const plugin = definePlugin({
      ...base,
      agents: [{ id: "tutor", name: "Tutor", description: "Spiega" }],
    });
    expect(plugin.capabilities.ui).toBeUndefined();
    expect(validatePlugin({ ...base, agents: [{ id: "tutor", name: "Tutor", description: "Spiega" }] })).toEqual([]);
  });

  test("ui: false è la rinuncia esplicita, e non viene sovrascritta", () => {
    const plugin = definePlugin({
      ...base,
      capabilities: { ...base.capabilities, ui: false as const },
      agents: [{ id: "tutor", name: "Tutor", description: "Spiega", workspace: true }],
    });
    expect(plugin.capabilities.ui).toBe(false);
    expect(resolveUi(plugin.capabilities)).toBeUndefined();
  });

  test("una ui dichiarata senza workspace resta un errore", () => {
    const problems = validatePlugin({
      ...base,
      capabilities: { ...base.capabilities, ui: { library: "chat" } },
      agents: [{ id: "tutor", name: "Tutor", description: "Spiega" }],
    });
    expect(problems.join(" ")).toContain("workspace: true");
  });
});
