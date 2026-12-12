import { describe, expect, test } from "bun:test";
import { hasWidget, splitFences } from "../splitFences";

describe("splitFences", () => {
  test("nessun blocco: tutta prosa, un solo segmento", () => {
    const out = splitFences("Ecco cosa ho trovato nei tuoi libri.");
    expect(out).toHaveLength(1);
    expect(out[0]?.kind).toBe("text");
  });

  test("un blocco chiuso: testo, widget, testo", () => {
    const out = splitFences("Ecco:\n```openui-lang\nroot = Card([])\n```\nCome promesso.");
    expect(out.map((s) => s.kind)).toEqual(["text", "widget", "text"]);
    expect(out[1]?.kind === "widget" && out[1].value).toBe("root = Card([])\n");
    expect(out[1]?.kind === "widget" && out[1].closed).toBe(true);
  });

  test("blocco ancora aperto (streaming): widget parziale, senza errore", () => {
    const out = splitFences("Ecco:\n```openui-lang\nroot = Card([he");
    expect(out.map((s) => s.kind)).toEqual(["text", "widget"]);
    expect(out[1]?.kind === "widget" && out[1].value).toBe("root = Card([he");
    expect(out[1]?.kind === "widget" && out[1].closed).toBe(false);
  });

  test("codice di un'altra lingua resta testo", () => {
    const out = splitFences("```ts\nconst a = 1;\n```");
    expect(out).toHaveLength(1);
    expect(out[0]?.kind).toBe("text");
  });

  test("due blocchi: alternanza corretta", () => {
    const out = splitFences(
      "Primo:\n```openui-lang\nroot = Card([])\n```\nSecondo:\n```openui-lang\nroot = Card([])\n```",
    );
    expect(out.map((s) => s.kind)).toEqual(["text", "widget", "text", "widget"]);
  });

  test("non produce segmenti vuoti", () => {
    const out = splitFences("```openui-lang\nroot = Card([])\n```");
    expect(out).toHaveLength(1);
    expect(out[0]?.kind).toBe("widget");
  });

  test("la riga di apertura può portare attributi", () => {
    const out = splitFences('```openui-lang title="Lettura"\nroot = Card([])\n```');
    expect(out[0]?.kind === "widget" && out[0].value).toBe("root = Card([])\n");
  });

  test("hasWidget riconosce il blocco anche a metà", () => {
    expect(hasWidget("```openui-lang\nroot")).toBe(true);
    expect(hasWidget("solo testo con ``` codice")).toBe(false);
  });
});
