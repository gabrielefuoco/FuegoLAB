import { describe, expect, test } from "bun:test";
import { copyText, legacyCopy } from "../clipboard";

function fakeDocument(options: { execResult?: boolean; throws?: boolean } = {}) {
  const appended: unknown[] = [];
  const removed: unknown[] = [];
  const created: Array<{ value: string; style: Record<string, string> }> = [];

  const document = {
    createElement: (tag: string) => {
      if (tag !== "textarea") throw new Error(`tag inatteso: ${tag}`);
      const node = {
        value: "",
        style: {} as Record<string, string>,
        setAttribute: () => {},
        select: () => {
          if (options.throws) throw new Error("niente selezione");
        },
        setSelectionRange: () => {},
      };
      created.push(node);
      return node;
    },
    body: {
      appendChild: (node: unknown) => void appended.push(node),
      removeChild: (node: unknown) => void removed.push(node),
    },
    execCommand: () => options.execResult ?? true,
  };

  return { document, appended, removed, created };
}

describe("copia negli appunti", () => {
  test("usa l'API moderna quando c'è", async () => {
    const written: string[] = [];
    const ok = await copyText("ciao", {
      clipboard: { writeText: async (text) => void written.push(text) },
    });
    expect(ok).toBe(true);
    expect(written).toEqual(["ciao"]);
  });

  test("se l'API moderna fallisce (contesto non sicuro) passa al fallback", async () => {
    const { document, created } = fakeDocument();
    const ok = await copyText("# Titolo\n\n- punto", {
      clipboard: {
        writeText: async () => {
          throw new Error("NotAllowedError");
        },
      },
      document: document as never,
    });
    expect(ok).toBe(true);
    expect(created[0].value).toBe("# Titolo\n\n- punto");
  });

  test("il fallback rimuove sempre la textarea temporanea", () => {
    const { document, appended, removed } = fakeDocument();
    expect(legacyCopy("x", document as never)).toBe(true);
    expect(appended).toHaveLength(1);
    expect(removed).toHaveLength(1);
  });

  test("se anche execCommand fallisce, restituisce false senza lanciare", async () => {
    const { document, removed } = fakeDocument({ execResult: false });
    const ok = await copyText("x", { document: document as never });
    expect(ok).toBe(false);
    expect(removed).toHaveLength(1);
  });

  test("testo vuoto non tocca gli appunti", async () => {
    let called = false;
    const ok = await copyText("", {
      clipboard: { writeText: async () => void (called = true) },
    });
    expect(ok).toBe(false);
    expect(called).toBe(false);
  });

  test("copia fedele di markdown con tabelle e LaTeX (niente normalizzazione)", async () => {
    const source = "$$\n\\int_0^1 x\\,dx\n$$\n\n| a | b |\n| - | - |\n| 1 | 2 |";
    const written: string[] = [];
    await copyText(source, {
      clipboard: { writeText: async (text) => void written.push(text) },
    });
    expect(written[0]).toBe(source);
  });
});
