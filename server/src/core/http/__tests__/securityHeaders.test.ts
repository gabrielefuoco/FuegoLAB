import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import type { AppEnv } from "../../auth/types";
import { errorHandler } from "../errors";
import { CSP_REPORT_ONLY, securityHeaders } from "../securityHeaders";

function buildApp() {
  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.use("*", securityHeaders);
  app.get("/api/health", (c) => c.json({ ok: true }));
  app.get("/", (c) => c.text("<html></html>"));
  return app;
}

describe("securityHeaders", () => {
  test("ogni risposta porta nosniff, Referrer-Policy, X-Frame-Options e frame-ancestors", async () => {
    const app = buildApp();
    for (const path of ["/api/health", "/"]) {
      const res = await app.request(path);
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
      expect(res.headers.get("x-frame-options")).toBe("DENY");
      expect(res.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
    }
  });

  test("la CSP completa è solo in report-only (non blocca ancora la PWA)", async () => {
    const app = buildApp();
    const res = await app.request("/");
    expect(res.headers.get("content-security-policy-report-only")).toBe(CSP_REPORT_ONLY);
    expect(res.headers.get("content-security-policy")).not.toContain("default-src");
  });

  test("la CSP riporta le origini esterne che la PWA usa davvero", () => {
    expect(CSP_REPORT_ONLY).toContain("frame-src https://www.youtube-nocookie.com");
    expect(CSP_REPORT_ONLY).toContain("img-src 'self' data: blob: https://i.ytimg.com");
    expect(CSP_REPORT_ONLY).toContain("object-src 'none'");
  });
});
