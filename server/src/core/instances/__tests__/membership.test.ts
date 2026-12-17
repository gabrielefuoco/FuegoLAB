import { afterEach, describe, expect, test } from "bun:test";
import { createTempTestDb } from "../../testing/db";
import {
  instances,
  instanceAgents,
  instanceMembers,
} from "../../db/schema";
import { AppError } from "../../http/errors";
import { defaultInstanceId } from "../defaults";
import { ensureDefaultInstance, findOwnedInstance, listInstanceAgents } from "../store";
import { assertMember, NotInstanceMemberError, roleOf } from "../membership";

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

describe("istanze — appartenenza", () => {
  test("roleOf: titolare, membro, estraneo (null)", () => {
    const { db } = setup();
    db.insert(instances)
      .values({ id: "inst-1", appId: "books", name: "La mia libreria", createdAt: new Date() })
      .run();
    db.insert(instanceMembers)
      .values([
        { instanceId: "inst-1", userId: "user-a", role: "owner" },
        { instanceId: "inst-1", userId: "user-b", role: "member" },
      ])
      .run();

    expect(roleOf(db, "inst-1", "user-a")).toBe("owner");
    expect(roleOf(db, "inst-1", "user-b")).toBe("member");
    expect(roleOf(db, "inst-1", "user-c")).toBeNull();
    expect(roleOf(db, "inst-missing", "user-a")).toBeNull();
  });

  test("assertMember restituisce il ruolo o lancia NOT_FOUND (404)", () => {
    const { db } = setup();
    db.insert(instances)
      .values({ id: "inst-1", appId: "books", name: "La mia libreria", createdAt: new Date() })
      .run();
    db.insert(instanceMembers)
      .values({ instanceId: "inst-1", userId: "user-a", role: "owner" })
      .run();

    expect(assertMember(db, "inst-1", "user-a")).toEqual({
      instanceId: "inst-1",
      userId: "user-a",
      role: "owner",
    });

    let thrown: unknown;
    try {
      assertMember(db, "inst-1", "user-b");
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(NotInstanceMemberError);
    expect(thrown).toBeInstanceOf(AppError);
    expect((thrown as AppError).code).toBe("NOT_FOUND");
    // Non si conferma nemmeno che l'istanza esista.
    expect((thrown as AppError).status).toBe(404);
  });

  test("un solo titolare per istanza (indice unico parziale)", () => {
    const { db } = setup();
    db.insert(instances)
      .values({ id: "inst-1", appId: "books", name: "La mia libreria", createdAt: new Date() })
      .run();
    db.insert(instanceMembers)
      .values({ instanceId: "inst-1", userId: "user-a", role: "owner" })
      .run();
    expect(() =>
      db
        .insert(instanceMembers)
        .values({ instanceId: "inst-1", userId: "user-b", role: "owner" })
        .run(),
    ).toThrow();
  });
});

describe("istanze — istanza di default", () => {
  test("ensureDefaultInstance crea istanza, agenti del manifest e titolare; è idempotente", () => {
    const { db } = setup();

    const created = ensureDefaultInstance(db, {
      userId: "user-a",
      appId: "fitness",
      now: new Date("2026-12-21T10:00:00.000Z"),
    });
    expect(created).not.toBeNull();
    expect(created!.id).toBe(defaultInstanceId("fitness", "user-a"));
    expect(created!.name).toBe("Palestra");
    expect(roleOf(db, created!.id, "user-a")).toBe("owner");
    expect(listInstanceAgents(db, created!.id).map((a) => [a.agentId, a.sort])).toEqual([
      ["gym-coach", 0],
      ["dietitian", 1],
    ]);

    // Seconda chiamata: stessa istanza, nessuna riga in più.
    const again = ensureDefaultInstance(db, { userId: "user-a", appId: "fitness" });
    expect(again!.id).toBe(created!.id);
    expect(findOwnedInstance(db, { userId: "user-a", appId: "fitness" })!.id).toBe(created!.id);
    expect(db.select().from(instances).all()).toHaveLength(1);
    expect(db.select().from(instanceAgents).all()).toHaveLength(2);
    expect(db.select().from(instanceMembers).all()).toHaveLength(1);
  });

  test("un'app senza istanza di default non ne crea una", () => {
    const { db } = setup();
    expect(ensureDefaultInstance(db, { userId: "user-a", appId: "viaggi" })).toBeNull();
    expect(db.select().from(instances).all()).toHaveLength(0);
  });

  test("l'istanza di default è per titolare: un altro utente ne ha una propria", () => {
    const { db } = setup();
    const a = ensureDefaultInstance(db, { userId: "user-a", appId: "books" });
    const b = ensureDefaultInstance(db, { userId: "user-b", appId: "books" });
    expect(a!.id).not.toBe(b!.id);
    expect(roleOf(db, a!.id, "user-b")).toBeNull();
  });
});
