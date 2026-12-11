import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { Type } from "typebox";
import type { AppEnv } from "../../auth/types";
import { makeFakeSessionUser } from "../../testing/fakeApp";
import { defineRoute } from "../defineRoute";
import { AppError, errorHandler } from "../errors";

interface ErrorBody {
  code: string;
  message: string;
  details?: Array<{ path: string; message: string }>;
}

function makeApp() {
  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.use("*", async (c, next) => {
    c.set("user", makeFakeSessionUser("u1"));
    await next();
  });
  return app;
}

describe("defineRoute helper tipizzato (Q15)", () => {
  test("valida params, converte e valida query, valida body e mappa AppError/status", async () => {
    const app = makeApp();

    defineRoute(app, {
      method: "get",
      path: "/items/:id",
      params: Type.Object({ id: Type.String({ pattern: "^[a-z0-9-]+$" }) }),
      query: Type.Object({
        limit: Type.Optional(Type.Number({ minimum: 1, maximum: 50 })),
        includeArchived: Type.Optional(Type.Boolean()),
      }),
      handler: ({ user, params, query }) => {
        if (params.id === "missing") throw new AppError("NOT_FOUND", "Assente", 404);
        return {
          userId: user.id,
          id: params.id,
          limit: (query.limit ?? 10) + 0,
          archived: Boolean(query.includeArchived),
        };
      },
    });

    defineRoute(app, {
      method: "post",
      path: "/items",
      body: Type.Object(
        { name: Type.String({ minLength: 2 }) },
        { additionalProperties: false },
      ),
      status: 201,
      handler: ({ body }) => ({ created: body.name }),
    });

    defineRoute(app, {
      method: "patch",
      path: "/items/:id",
      params: Type.Object({ id: Type.String({ minLength: 1 }) }),
      body: Type.Object({ name: Type.Optional(Type.String({ minLength: 1 })) }),
      mapError: (err, c) => {
        if (!(err instanceof AppError)) return null;
        return c.json({ code: err.code, message: `mapped:${err.message}` }, 409);
      },
      handler: ({ params, body }) => {
        if (params.id === "boom") throw new AppError("INTERNAL", "rottura");
        return { id: params.id, name: body.name ?? null };
      },
    });

    // Query convertita da stringhe a number + boolean
    const okGet = await app.request("/items/abc-1?limit=25&includeArchived=true");
    expect(okGet.status).toBe(200);
    expect(await okGet.json()).toEqual({
      userId: "u1",
      id: "abc-1",
      limit: 25,
      archived: true,
    });

    // Query fuori range -> 400 VALIDATION con details sul campo
    const badQuery = await app.request("/items/abc-1?limit=999");
    expect(badQuery.status).toBe(400);
    const badQueryBody = (await badQuery.json()) as ErrorBody;
    expect(badQueryBody.code).toBe("VALIDATION");
    expect(badQueryBody.details?.[0]?.path).toBe("/limit");

    // AppError -> 404 dall'errorHandler centrale
    const notFound = await app.request("/items/missing");
    expect(notFound.status).toBe(404);

    // Body valido -> 201; campo extra -> 400 con details
    expect(
      (
        await app.request("/items", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "Panca" }),
        })
      ).status,
    ).toBe(201);

    const extraField = await app.request("/items", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Panca", extra: 1 }),
    });
    expect(extraField.status).toBe(400);
    expect(((await extraField.json()) as ErrorBody).code).toBe("VALIDATION");

    // JSON malformato -> 400 con il messaggio storico
    const brokenJson = await app.request("/items", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{ non-json",
    });
    expect(brokenJson.status).toBe(400);
    expect(((await brokenJson.json()) as ErrorBody).message).toBe(
      "Corpo JSON non valido",
    );

    // path param non conforme al pattern -> 400 VALIDATION
    const badParam = await app.request("/items/ABC_1");
    expect(badParam.status).toBe(400);
    expect(((await badParam.json()) as ErrorBody).details?.[0]?.path).toBe("/id");

    // mapError intercetta l'errore di dominio
    const mapped = await app.request("/items/boom", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "x" }),
    });
    expect(mapped.status).toBe(409);
    expect(((await mapped.json()) as ErrorBody).message).toBe("mapped:rottura");
  });
});
