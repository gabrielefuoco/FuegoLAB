import { describe, expect, test } from "bun:test";
import { parseKey } from "../index";

describe("parseKey — la chiave del workspace nella cwd del client", () => {
  test("un solo segmento: l'id dell'istanza (ticket 171)", () => {
    expect(parseKey("inst-studio-Ti23ytq8")).toEqual({
      key: "inst-studio-Ti23ytq8",
      inner: "",
    });
    expect(parseKey("legacy-u1-librarian")).toEqual({
      key: "legacy-u1-librarian",
      inner: "",
    });
  });

  test("con una sottocartella dentro il workspace", () => {
    expect(parseKey("inst-trips-abc/notes")).toEqual({
      key: "inst-trips-abc",
      inner: "notes",
    });
    expect(parseKey("inst-trips-abc/inbox/fonte.pdf")).toEqual({
      key: "inst-trips-abc",
      inner: "inbox/fonte.pdf",
    });
  });

  test("cwd vuota o non valida → null (mai fuori dal volume)", () => {
    expect(parseKey("")).toBeNull();
    expect(parseKey("/")).toBeNull();
    expect(parseKey("../etc")).toBeNull();
    expect(parseKey("..")).toBeNull();
    expect(parseKey("a b")).toBeNull();
  });
});
