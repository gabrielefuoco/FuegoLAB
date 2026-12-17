import { afterEach, describe, expect, test } from "bun:test";
import { createTempTestDb } from "../../testing/db";
import { instanceMembers, instances } from "../../db/schema";
import { AppError } from "../../http/errors";
import { createInstanceResolver } from "../request";
import { defaultInstanceId } from "../defaults";

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

function setup() {
  const tdb = createTempTestDb();
  cleanups.push(tdb.cleanup);
  tdb.seedUsers([
    { id: "user-a", name: "Alice", email: "alice@example.com" },
    { id: "user-b", name: "Bob", email: "bob@example.com" },
  ]);
  return tdb;
}

describe("risoluzione dell'istanza per le rotte (ticket 171)", () => {
  test("senza ?instance= usa (e crea) l'istanza di default dell'utente per l'app", () => {
    const { db } = setup();
    const resolve = createInstanceResolver(db);

    const first = resolve({ appId: "books", userId: "user-a" });
    expect(first).toBe(defaultInstanceId("books", "user-a"));
    // Idempotente: la seconda chiamata riusa la stessa istanza.
    expect(resolve({ appId: "books", userId: "user-a" })).toBe(first);
    expect(
      db.select().from(instances).all().filter((i) => i.appId === "books"),
    ).toHaveLength(1);

    // Un'altra app dello stesso utente ha la sua istanza.
    expect(resolve({ appId: "fitness", userId: "user-a" })).toBe(
      defaultInstanceId("fitness", "user-a"),
    );
  });

  test("?instance= è usato solo se l'utente è membro; un non-membro riceve 404", () => {
    const { db } = setup();
    const resolve = createInstanceResolver(db);
    const now = new Date();
    db.insert(instances)
      .values({ id: "inst-viaggio", appId: "viaggi", name: "Viaggio", createdAt: now })
      .run();
    db.insert(instanceMembers)
      .values([
        { instanceId: "inst-viaggio", userId: "user-a", role: "owner" },
        { instanceId: "inst-viaggio", userId: "user-b", role: "member" },
      ])
      .run();

    expect(
      resolve({ appId: "viaggi", userId: "user-a", requested: "inst-viaggio" }),
    ).toBe("inst-viaggio");
    expect(
      resolve({ appId: "viaggi", userId: "user-b", requested: "inst-viaggio" }),
    ).toBe("inst-viaggio");

    let thrown: unknown;
    try {
      resolve({ appId: "viaggi", userId: "user-c", requested: "inst-viaggio" });
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(AppError);
    expect((thrown as AppError).code).toBe("NOT_FOUND");
    expect((thrown as AppError).status).toBe(404);
  });

  test("un'app senza istanza di default e senza ?instance= risponde 404", () => {
    const { db } = setup();
    const resolve = createInstanceResolver(db);
    expect(() => resolve({ appId: "viaggi", userId: "user-a" })).toThrow(
      /Nessuna istanza di default/,
    );
  });
});
