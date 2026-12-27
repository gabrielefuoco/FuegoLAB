import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { createAuth } from "../../auth/createAuth";
import type { AppEnv } from "../../auth/types";
import { createTempTestDb, fullTestSchema } from "../../testing/db";
import { errorHandler, jsonError } from "../errors";
import {
  AUTH_EMAIL_FAILURE_LIMIT,
  AUTH_FAILURE_LIMIT,
  createAuthThrottle,
  createPasswordPolicy,
  hashEmailForLog,
} from "../authThrottle";

function buildThrottleApp(options: Parameters<typeof createAuthThrottle>[0] = {}) {
  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.use("/api/auth/*", createAuthThrottle(options));
  app.use("/api/auth/*", createPasswordPolicy(options));

  // Finto handler Better Auth: 401 su password sbagliata, 200 su quella giusta,
  // 200 sulla registrazione. `testPasswords` fa da "database".
  const testPasswords = new Map<string, string>([
    ["io@example.com", "una-password-lunga-e-sicura"],
  ]);

  app.post("/api/auth/sign-in/email", async (c) => {
    const body = (await c.req.json()) as { email?: string; password?: string };
    const expected = testPasswords.get((body.email ?? "").toLowerCase());
    if (!expected || expected !== body.password) {
      return jsonError(c, "UNAUTHENTICATED", "Invalid email or password", 401);
    }
    return c.json({ user: { email: body.email } });
  });
  app.post("/api/auth/sign-up/email", (c) => c.json({ ok: true }));
  app.post("/api/auth/change-password", (c) => c.json({ ok: true }));

  return { app };
}

function signIn(
  app: Hono<AppEnv>,
  ip: string | undefined,
  email: string,
  password: string,
): Promise<Response> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (ip !== undefined) headers["cf-connecting-ip"] = ip;
  return Promise.resolve(
    app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers,
      body: JSON.stringify({ email, password }),
    }),
  );
}

describe("authThrottle — login", () => {
  test("10 fallimenti dallo stesso IP → 429 con Retry-After; un altro IP riparte da zero", async () => {
    const { app } = buildThrottleApp({ logLine: () => {} });

    for (let i = 0; i < AUTH_FAILURE_LIMIT; i++) {
      const res = await signIn(app, "203.0.113.7", "io@example.com", "sbagliata");
      expect(res.status).toBe(401);
    }
    const blocked = await signIn(app, "203.0.113.7", "io@example.com", "sbagliata");
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);

    // Anche con la password giusta l'IP bloccato resta fuori (è il punto).
    const blockedGood = await signIn(
      app,
      "203.0.113.7",
      "io@example.com",
      "una-password-lunga-e-sicura",
    );
    expect(blockedGood.status).toBe(429);

    // Hotspot: altro IP, stesso account → i tentativi ripartono (401, non 429).
    const otherIp = await signIn(app, "198.51.100.9", "io@example.com", "sbagliata");
    expect(otherIp.status).toBe(401);
  });

  test("il limite per email vale anche da un IP diverso", async () => {
    const { app } = buildThrottleApp({ logLine: () => {} });
    for (let i = 0; i < AUTH_EMAIL_FAILURE_LIMIT; i++) {
      await signIn(app, `203.0.113.${i + 1}`, "io@example.com", "sbagliata");
    }
    const res = await signIn(app, "198.51.100.200", "io@example.com", "sbagliata");
    expect(res.status).toBe(429);
    // Un'altra email dallo stesso IP nuovo non è toccata.
    const other = await signIn(app, "198.51.100.200", "altro@example.com", "sbagliata");
    expect(other.status).toBe(401);
  });

  test("i login riusciti non consumano il budget", async () => {
    const { app } = buildThrottleApp({ logLine: () => {} });
    for (let i = 0; i < AUTH_FAILURE_LIMIT + 5; i++) {
      const res = await signIn(
        app,
        "203.0.113.7",
        "io@example.com",
        "una-password-lunga-e-sicura",
      );
      expect(res.status).toBe(200);
    }
    // ...e il budget dei fallimenti è ancora intatto.
    const wrong = await signIn(app, "203.0.113.7", "io@example.com", "sbagliata");
    expect(wrong.status).toBe(401);
  });

  test("senza CF-Connecting-IP (accesso diretto) si usa un secchio solo, non un bypass", async () => {
    const { app } = buildThrottleApp({ logLine: () => {} });
    for (let i = 0; i < AUTH_FAILURE_LIMIT; i++) {
      await signIn(app, undefined, "io@example.com", "sbagliata");
    }
    const res = await signIn(app, undefined, "io@example.com", "sbagliata");
    expect(res.status).toBe(429);
  });

  test("X-Forwarded-For non sposta il secchio: decide solo CF-Connecting-IP", async () => {
    const { app } = buildThrottleApp({ logLine: () => {} });
    for (let i = 0; i < AUTH_FAILURE_LIMIT; i++) {
      await signIn(app, "203.0.113.7", "io@example.com", "sbagliata");
    }
    const res = await app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": "203.0.113.7",
        "x-forwarded-for": "198.51.100.1",
      },
      body: JSON.stringify({ email: "io@example.com", password: "sbagliata" }),
    });
    expect(res.status).toBe(429);
  });

  test("la finestra scorre: dopo 15 minuti si riprova", async () => {
    let t = 1_000_000;
    const { app } = buildThrottleApp({ now: () => t, logLine: () => {} });
    for (let i = 0; i < AUTH_FAILURE_LIMIT; i++) {
      await signIn(app, "203.0.113.7", "io@example.com", "sbagliata");
    }
    expect((await signIn(app, "203.0.113.7", "io@example.com", "sbagliata")).status).toBe(429);
    t += 15 * 60 * 1000 + 1;
    expect((await signIn(app, "203.0.113.7", "io@example.com", "sbagliata")).status).toBe(401);
  });

  test("l'audit log ha IP e hash dell'email, mai password o email in chiaro", async () => {
    const lines: string[] = [];
    const { app } = buildThrottleApp({ logLine: (line) => lines.push(line) });
    await signIn(app, "203.0.113.7", "io@example.com", "password-segretissima");
    expect(lines.length).toBe(1);
    expect(lines[0]).toContain("203.0.113.7");
    expect(lines[0]).toContain(hashEmailForLog("io@example.com"));
    expect(lines[0]).not.toContain("io@example.com");
    expect(lines[0]).not.toContain("password-segretissima");
  });
});

describe("authThrottle — registrazione", () => {
  test("una registrazione per IP ogni 15 minuti", async () => {
    const { app } = buildThrottleApp({ logLine: () => {} });
    const req = () =>
      app.request("/api/auth/sign-up/email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "cf-connecting-ip": "203.0.113.7",
        },
        body: JSON.stringify({
          email: "amico@example.com",
          password: "una-password-lunga-e-sicura",
          name: "Amico",
        }),
      });
    expect((await req()).status).toBe(200);
    expect((await req()).status).toBe(429);
    const other = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": "198.51.100.2",
      },
      body: JSON.stringify({
        email: "amico2@example.com",
        password: "una-password-lunga-e-sicura",
        name: "Amico",
      }),
    });
    expect(other.status).toBe(200);
  });
});

describe("password policy", () => {
  function signUpWith(password: string, extra: Record<string, string> = {}) {
    const app = new Hono<AppEnv>();
    app.onError(errorHandler);
    app.use("/api/auth/*", createPasswordPolicy());
    app.post("/api/auth/sign-up/email", (c) => c.json({ ok: true }));
    app.post("/api/auth/sign-in/email", (c) => c.json({ ok: true }));
    return app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "gabriele@example.com",
        password,
        name: "Gabriele",
        ...extra,
      }),
    });
  }

  test("meno di 12 caratteri → 400", async () => {
    const res = await signUpWith("corta-123");
    expect(res.status).toBe(400);
    expect(((await res.json()) as { code: string }).code).toBe("VALIDATION");
  });

  test("password comune o con frammento vietato → 400", async () => {
    expect((await signUpWith("password123")).status).toBe(400);
    expect((await signUpWith("xx-qwerty-xx1")).status).toBe(400);
  });

  test("password che contiene email o nome → 400", async () => {
    expect((await signUpWith("gabriele-password-1")).status).toBe(400);
    expect((await signUpWith("la-mia-password-gabriele")).status).toBe(400);
  });

  test("password lunga e non comune → passa", async () => {
    expect((await signUpWith("cavallo-batteria-graffetta-9")).status).toBe(200);
  });

  test("il login non è soggetto alla policy (una vecchia password debole deve poter entrare)", async () => {
    const app = new Hono<AppEnv>();
    app.onError(errorHandler);
    app.use("/api/auth/*", createPasswordPolicy());
    app.post("/api/auth/sign-in/email", (c) => c.json({ ok: true }));
    const res = await app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "io@example.com", password: "password123" }),
    });
    expect(res.status).toBe(200);
  });
});

describe("authThrottle + Better Auth vero (integrazione)", () => {
  test("dopo 10 login sbagliati il 429 arriva prima di Better Auth, con Retry-After", async () => {
    const tdb = createTempTestDb({ fileBacked: true });
    try {
      const auth = createAuth({
        db: tdb.db,
        schema: fullTestSchema,
        secret: "test-secret-di-almeno-32-caratteri-per-better-auth",
        baseURL: "http://127.0.0.1:3000",
        trustedOrigins: ["http://127.0.0.1:3000"],
        signupMode: "invite",
        inviteCode: "codice-invito-segreto-1234",
      });

      const app = new Hono<AppEnv>();
      app.onError(errorHandler);
      app.use("/api/auth/*", createAuthThrottle({ logLine: () => {} }));
      app.use("/api/auth/*", createPasswordPolicy());
      app.all("/api/auth/*", (c) => auth.handler(c.req.raw));

      // Registrazione con password debole: la policy risponde 400 prima di Better Auth.
      const weak = await app.request("/api/auth/sign-up/email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-invite-code": "codice-invito-segreto-1234",
          "cf-connecting-ip": "203.0.113.7",
        },
        body: JSON.stringify({
          email: "io@example.com",
          password: "password123",
          name: "Io",
        }),
      });
      expect(weak.status).toBe(400);

      // Registrazione buona (un altro IP: quella sopra ha già consumato il suo).
      const good = await app.request("/api/auth/sign-up/email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-invite-code": "codice-invito-segreto-1234",
          "cf-connecting-ip": "198.51.100.1",
        },
        body: JSON.stringify({
          email: "io@example.com",
          password: "cavallo-batteria-graffetta-9",
          name: "Io",
        }),
      });
      expect(good.status).toBe(200);

      const login = (ip: string, password: string) =>
        app.request("/api/auth/sign-in/email", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "cf-connecting-ip": ip,
          },
          body: JSON.stringify({ email: "io@example.com", password }),
        });

      for (let i = 0; i < AUTH_FAILURE_LIMIT; i++) {
        expect((await login("203.0.113.55", "sbagliata-non-questa")).status).toBe(401);
      }
      const blocked = await login("203.0.113.55", "cavallo-batteria-graffetta-9");
      expect(blocked.status).toBe(429);
      expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);

      // La password giusta da un IP pulito entra ancora.
      expect((await login("198.51.100.1", "cavallo-batteria-graffetta-9")).status).toBe(200);
    } finally {
      tdb.cleanup();
    }
  });
});
