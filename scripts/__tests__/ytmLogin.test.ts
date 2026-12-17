import { describe, expect, test } from "bun:test";
import {
  MANUAL_STEPS,
  buildManualSessionPayload,
  buildSessionPayloadFromCookies,
  buildYtcfgProbeScript,
  filterYoutubeCookies,
  hasPapisid,
  isYoutubeDomain,
  parseHeaderFileText,
  probeLoggedIn,
  resolveInstanceId,
  sapisidHash,
  YtmLoginError,
  type CookieLike,
} from "../ytm-login-lib";

const COOKIES: CookieLike[] = [
  { name: "SID", value: "google-gmail-secret", domain: ".google.com" },
  { name: "__Secure-3PSID", value: "google-3psid", domain: ".google.com" },
  { name: "__Secure-3PAPISID", value: "papi-value", domain: ".youtube.com" },
  { name: "SAPISID", value: "sapisid-value", domain: ".youtube.com" },
  { name: "VISITOR_INFO1_LIVE", value: "visitor-cookie", domain: "music.youtube.com" },
  { name: "PREF", value: "pref-cookie", domain: ".youtube.com" },
  { name: "EVIL", value: "no", domain: "evil-youtube.com" },
];

describe("ytm-login: cookie solo YouTube", () => {
  test("isYoutubeDomain tiene youtube.com/music.youtube.com e scarta google e domini sosia", () => {
    expect(isYoutubeDomain(".youtube.com")).toBe(true);
    expect(isYoutubeDomain("music.youtube.com")).toBe(true);
    expect(isYoutubeDomain("www.youtube.com")).toBe(true);
    expect(isYoutubeDomain(".google.com")).toBe(false);
    expect(isYoutubeDomain("accounts.google.com")).toBe(false);
    expect(isYoutubeDomain("evil-youtube.com")).toBe(false);
    expect(isYoutubeDomain("youtube.com.evil.test")).toBe(false);
    expect(isYoutubeDomain("")).toBe(false);
  });

  test("filterYoutubeCookies scarta i cookie Google, deduplica per nome e ordina", () => {
    const filtered = filterYoutubeCookies([
      ...COOKIES,
      { name: "SAPISID", value: "duplicato", domain: "music.youtube.com" },
    ]);
    expect(filtered.map((cookie) => cookie.name)).toEqual([
      "__Secure-3PAPISID",
      "PREF",
      "SAPISID",
      "VISITOR_INFO1_LIVE",
    ]);
    expect(filtered.every((cookie) => isYoutubeDomain(cookie.domain))).toBe(true);
    expect(filtered.find((cookie) => cookie.name === "SAPISID")?.value).toBe(
      "sapisid-value",
    );
    expect(hasPapisid(filtered)).toBe(true);
  });

  test("senza __Secure-3PAPISID il payload viene rifiutato", () => {
    expect(() =>
      buildSessionPayloadFromCookies({
        cookies: [{ name: "SID", value: "x", domain: ".youtube.com" }],
        now: new Date("2026-12-17T10:00:00.000Z"),
      }),
    ).toThrow(YtmLoginError);
  });
});

describe("ytm-login: SAPISIDHASH e payload del segreto", () => {
  test("sapisidHash calcola SAPISIDHASH <ts>_<sha1(ts sapisid origin)>", () => {
    expect(sapisidHash("abc", "https://music.youtube.com", 1700000000)).toBe(
      "SAPISIDHASH 1700000000_2f3ec011e870f3fbd0238c090c2062c208cead32",
    );
  });

  test("buildSessionPayloadFromCookies: solo cookie YouTube, SAPISIDHASH e sonda ytcfg", () => {
    const now = new Date("2026-12-17T10:00:00.000Z");
    const payload = buildSessionPayloadFromCookies({
      cookies: COOKIES,
      probe: {
        LOGGED_IN: true,
        DATASYNC_ID: "sync-123",
        DELEGATED_SESSION_ID: "delegated-456",
        SESSION_INDEX: 0,
        VISITOR_DATA: "visitor-abc",
        INNERTUBE_CLIENT_VERSION: "2.20261217.00.00",
      },
      now,
    });
    expect(payload.origin).toBe("https://music.youtube.com");
    expect(payload["x-goog-authuser"]).toBe("0");
    expect(payload.capturedAt).toBe("2026-12-17T10:00:00.000Z");
    expect(payload.cookie).toContain("__Secure-3PAPISID=papi-value");
    expect(payload.cookie).not.toContain("google-gmail-secret");
    expect(payload.cookie).not.toContain("__Secure-3PSID");
    expect(payload.cookie).not.toContain("EVIL");
    expect(payload.authorization).toBe(
      sapisidHash("papi-value", "https://music.youtube.com", 1797501600),
    );
    expect(payload.dataSyncId).toBe("sync-123");
    expect(payload.authUser).toBe("0");
    expect(payload.visitorData).toBe("visitor-abc");
    expect(payload.clientVersion).toBe("2.20261217.00.00");
  });

  test("la sonda dice LOGGED_IN falso: payload rifiutato", () => {
    expect(() =>
      buildSessionPayloadFromCookies({
        cookies: COOKIES,
        probe: { LOGGED_IN: false },
      }),
    ).toThrow(YtmLoginError);
    expect(probeLoggedIn({ LOGGED_IN: "true" })).toBe(true);
    expect(probeLoggedIn({ LOGGED_IN: "false" })).toBe(false);
    expect(probeLoggedIn(null)).toBe(false);
  });

  test("buildYtcfgProbeScript legge i campi ytcfg della pagina", () => {
    const script = buildYtcfgProbeScript();
    for (const key of [
      "LOGGED_IN",
      "DELEGATED_SESSION_ID",
      "DATASYNC_ID",
      "SESSION_INDEX",
      "VISITOR_DATA",
      "INNERTUBE_CLIENT_VERSION",
    ]) {
      expect(script).toContain(key);
    }
    expect(script).toContain("window.ytcfg");
  });
});

describe("ytm-login: ripiego --manual (header o cURL)", () => {
  test("parseHeaderFileText legge un blocco header, anche continuato", () => {
    const headers = parseHeaderFileText(
      [
        "Cookie: __Secure-3PAPISID=manual-papi; SID=manual-sid",
        "Authorization: SAPISIDHASH vecchio_valore",
        "X-Goog-AuthUser: 0",
        "Origin: https://music.youtube.com",
        "Accept: */*",
      ].join("\r\n"),
    );
    expect(headers.cookie).toContain("__Secure-3PAPISID=manual-papi");
    expect(headers["x-goog-authuser"]).toBe("0");
    expect(headers.origin).toBe("https://music.youtube.com");
  });

  test("parseHeaderFileText legge Copy as cURL (-H e --cookie)", () => {
    const headers = parseHeaderFileText(
      `curl 'https://music.youtube.com/youtubei/v1/browse' \\
        -H 'cookie: __Secure-3PAPISID=curl-papi; SAPISID=curl-sapisid' \\
        -H 'origin: https://music.youtube.com' \\
        -H 'x-goog-authuser: 0'`,
    );
    expect(headers.cookie).toContain("__Secure-3PAPISID=curl-papi");
    expect(headers["x-goog-authuser"]).toBe("0");
    expect(headers.origin).toBe("https://music.youtube.com");
  });

  test("buildManualSessionPayload ricalcola authorization dal cookie", () => {
    const now = new Date("2026-12-17T10:00:00.000Z");
    const payload = buildManualSessionPayload(
      [
        "cookie: __Secure-3PAPISID=manual-papi; SAPISID=manual-sapisid",
        "authorization: SAPISIDHASH 1_vecchio",
        "x-goog-authuser: 2",
        "origin: https://music.youtube.com",
      ].join("\n"),
      { now },
    );
    expect(payload.cookie).toBe("__Secure-3PAPISID=manual-papi; SAPISID=manual-sapisid");
    expect(payload.authorization).toBe(
      sapisidHash("manual-papi", "https://music.youtube.com", 1797501600),
    );
    expect(payload.authorization).not.toContain("1_vecchio");
    expect(payload["x-goog-authuser"]).toBe("2");
    expect(payload.origin).toBe("https://music.youtube.com");
    expect(payload.capturedAt).toBe("2026-12-17T10:00:00.000Z");
  });

  test("--manual senza cookie o senza __Secure-3PAPISID viene rifiutato", () => {
    expect(() => buildManualSessionPayload("origin: https://music.youtube.com")).toThrow(
      YtmLoginError,
    );
    expect(() =>
      buildManualSessionPayload("cookie: SID=senza-papisid\norigin: https://music.youtube.com"),
    ).toThrow(YtmLoginError);
  });

  test("le istruzioni manuali nominano --manual", () => {
    expect(MANUAL_STEPS).toContain("--manual");
    expect(MANUAL_STEPS).toContain("__Secure-3PAPISID");
  });
});

describe("ytm-login: risoluzione dell'istanza", () => {
  const instances = [
    { id: "inst-a", name: "I miei media", appId: "media" },
    { id: "inst-b", name: "Condivisa", appId: "media" },
    { id: "inst-c", name: "Condivisa", appId: "media" },
  ];

  test("accetta l'id così com'è e il nome se unico", () => {
    expect(resolveInstanceId(instances, "inst-b").id).toBe("inst-b");
    expect(resolveInstanceId(instances, "I miei media").id).toBe("inst-a");
  });

  test("nome ambiguo, sconosciuto o vuoto danno errore leggibile", () => {
    expect(() => resolveInstanceId(instances, "Condivisa")).toThrow(/ambiguo/i);
    expect(() => resolveInstanceId(instances, "inesistente")).toThrow(/non trovata/i);
    expect(() => resolveInstanceId(instances, "  ")).toThrow(YtmLoginError);
  });
});
