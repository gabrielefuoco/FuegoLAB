/**
 * Il Web Push lato browser (ticket 193): le parti **pure** — conversione della chiave
 * VAPID, forma dell'abbonamento da mandare al server, avviso iOS — provate senza rete e
 * senza browser.
 */
import { describe, expect, test } from "bun:test";
import {
  needsIosInstallHint,
  registrationFromSubscription,
  urlBase64ToUint8Array,
} from "../push";

describe("Web Push client: chiave pubblica VAPID", () => {
  test("base64url senza padding → byte, come vuole applicationServerKey", () => {
    // 65 byte: 0x04 + 64 byte, come la chiave pubblica P-256 di un dispositivo.
    const raw = new Uint8Array(65);
    raw[0] = 0x04;
    for (let i = 1; i < raw.length; i += 1) raw[i] = i;
    const base64url = Buffer.from(raw).toString("base64url");
    expect(base64url.includes("=")).toBe(false);
    expect(base64url.length % 4 === 0).toBe(false);
    const bytes = urlBase64ToUint8Array(base64url);
    expect(bytes.length).toBe(65);
    expect(Array.from(bytes)).toEqual(Array.from(raw));
    expect(bytes[0]).toBe(0x04);
  });

  test("base64url con i caratteri speciali (- e _) resta corretto", () => {
    const raw = Uint8Array.from([0xfb, 0xff, 0xfe, 0x01]);
    const base64url = Buffer.from(raw).toString("base64url");
    expect(/[-_]/.test(base64url)).toBe(true);
    expect(Array.from(urlBase64ToUint8Array(base64url))).toEqual(Array.from(raw));
  });
});

describe("Web Push client: abbonamento del dispositivo", () => {
  const device = {
    endpoint: "https://fcm.googleapis.com/fcm/send/abc",
    keys: { p256dh: "cHVi", auth: "YXV0aA" },
  };

  test("endpoint + chiavi → corpo del POST, con lo user agent se c'è", () => {
    expect(registrationFromSubscription(device, "FakeBrowser/1.0")).toEqual({
      endpoint: device.endpoint,
      keys: device.keys,
      userAgent: "FakeBrowser/1.0",
    });
    expect(registrationFromSubscription(device)).toEqual({
      endpoint: device.endpoint,
      keys: device.keys,
    });
  });

  test("abbonamento incompleto → null, non un POST che il server rifiuterebbe", () => {
    expect(registrationFromSubscription(null)).toBeNull();
    expect(registrationFromSubscription({ endpoint: "", keys: device.keys })).toBeNull();
    expect(
      registrationFromSubscription({ endpoint: device.endpoint, keys: { p256dh: "x" } }),
    ).toBeNull();
    expect(
      registrationFromSubscription({ endpoint: device.endpoint, keys: undefined }),
    ).toBeNull();
  });
});

describe("Web Push client: avviso iOS", () => {
  test("iPhone/iPad nella schermata Home → nessun avviso", () => {
    expect(
      needsIosInstallHint(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15",
        true,
      ),
    ).toBe(false);
  });

  test("iPhone/iPad nel browser → avviso («aggiungi alla schermata Home»)", () => {
    expect(
      needsIosInstallHint(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15",
        false,
      ),
    ).toBe(true);
    expect(
      needsIosInstallHint("Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)", false),
    ).toBe(true);
  });

  test("desktop e Android → nessun avviso iOS", () => {
    expect(
      needsIosInstallHint("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131", false),
    ).toBe(false);
    expect(
      needsIosInstallHint("Mozilla/5.0 (Linux; Android 15; Pixel 8) Chrome/131", false),
    ).toBe(false);
  });
});

/**
 * Iscrizione e disiscrizione del dispositivo, con un **browser finto** (navigator,
 * Notification, PushManager) e un `fetch` finto: niente rete, e si guarda esattamente
 * quali chiamate partono — compreso il caso in cui il permesso viene rifiutato, che non
 * deve produrre nessun errore e nessun POST.
 */
type FakeSubscription = {
  endpoint: string;
  toJSON: () => { endpoint: string; keys: { p256dh: string; auth: string } };
  unsubscribe: () => Promise<boolean>;
};

function installFakeBrowser(options: {
  permission: NotificationPermission;
  requestResult?: NotificationPermission;
  existingSubscription?: FakeSubscription | null;
  subscribeResult?: FakeSubscription;
}) {
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  const original = {
    fetch: globalThis.fetch,
    Notification: (globalThis as { Notification?: unknown }).Notification,
    PushManager: (globalThis as { PushManager?: unknown }).PushManager,
    navigatorDescriptor: Object.getOwnPropertyDescriptor(globalThis, "navigator"),
  };
  const unsubscribed: string[] = [];
  const subscribeOptions: unknown[] = [];
  const registration = {
    pushManager: {
      getSubscription: async () => options.existingSubscription ?? null,
      subscribe: async (init: unknown) => {
        subscribeOptions.push(init);
        return (
          options.subscribeResult ?? {
            endpoint: "https://push.example.test/send/new",
            toJSON: () => ({
              endpoint: "https://push.example.test/send/new",
              keys: { p256dh: "cHVi", auth: "YXV0aA" },
            }),
            unsubscribe: async () => true,
          }
        );
      },
    },
  };
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      userAgent: "FakeBrowser/1.0",
      serviceWorker: {
        getRegistration: async () => registration,
        register: async () => registration,
      },
    },
  });
  (globalThis as { Notification?: unknown }).Notification = {
    permission: options.permission,
    requestPermission: async () => options.requestResult ?? options.permission,
  };
  (globalThis as { PushManager?: unknown }).PushManager = function PushManager() {};
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    calls.push({
      url,
      method: init?.method ?? "GET",
      ...(init?.body ? { body: String(init.body) } : {}),
    });
    if (url === "/api/push/public-key") {
      return new Response(
        JSON.stringify({ enabled: true, publicKey: "BAQEBAQ" }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.startsWith("/api/push/subscriptions")) {
      return new Response(JSON.stringify({ removed: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;

  return {
    calls,
    unsubscribed,
    subscribeOptions,
    cleanup: () => {
      globalThis.fetch = original.fetch;
      if (original.Notification === undefined) {
        delete (globalThis as { Notification?: unknown }).Notification;
      } else {
        (globalThis as { Notification?: unknown }).Notification = original.Notification;
      }
      if (original.PushManager === undefined) {
        delete (globalThis as { PushManager?: unknown }).PushManager;
      } else {
        (globalThis as { PushManager?: unknown }).PushManager = original.PushManager;
      }
      if (original.navigatorDescriptor) {
        Object.defineProperty(globalThis, "navigator", original.navigatorDescriptor);
      }
    },
  };
}

describe("Web Push client: iscrizione e disiscrizione", () => {
  test("permesso concesso: subscribe con la chiave VAPID e POST dell'abbonamento", async () => {
    const { subscribeThisDevice } = await import("../push");
    const browser = installFakeBrowser({ permission: "default", requestResult: "granted" });
    try {
      const outcome = await subscribeThisDevice();
      expect(outcome).toBe("subscribed");
      expect(browser.subscribeOptions.length).toBe(1);
      const init = browser.subscribeOptions[0] as {
        userVisibleOnly: boolean;
        applicationServerKey: Uint8Array;
      };
      expect(init.userVisibleOnly).toBe(true);
      expect(Array.from(init.applicationServerKey)).toEqual(
        Array.from(urlBase64ToUint8Array("BAQEBAQ")),
      );
      const post = browser.calls.find(
        (call) => call.url === "/api/push/subscriptions" && call.method === "POST",
      );
      expect(post).toBeDefined();
      expect(JSON.parse(post!.body!)).toEqual({
        endpoint: "https://push.example.test/send/new",
        keys: { p256dh: "cHVi", auth: "YXV0aA" },
        userAgent: "FakeBrowser/1.0",
      });
    } finally {
      browser.cleanup();
    }
  });

  test("permesso rifiutato: nessun errore, nessun POST, resta l'inbox", async () => {
    const { subscribeThisDevice } = await import("../push");
    const browser = installFakeBrowser({ permission: "default", requestResult: "denied" });
    try {
      expect(await subscribeThisDevice()).toBe("denied");
      expect(browser.calls.some((call) => call.method === "POST")).toBe(false);
      expect(browser.subscribeOptions.length).toBe(0);
    } finally {
      browser.cleanup();
    }
  });

  test("permesso già negato: si dice «denied» senza richiederlo di nuovo", async () => {
    const { subscribeThisDevice } = await import("../push");
    const browser = installFakeBrowser({ permission: "denied" });
    try {
      expect(await subscribeThisDevice()).toBe("denied");
    } finally {
      browser.cleanup();
    }
  });

  test("disiscrizione: DELETE con l'endpoint e unsubscribe nel browser", async () => {
    const { unsubscribeThisDevice } = await import("../push");
    const browser = installFakeBrowser({ permission: "granted" });
    try {
      // Il dispositivo è già abbonato: getSubscription torna un abbonamento esistente.
      const { getPushDeviceState } = await import("../push");
      expect(await getPushDeviceState()).toBe("unsubscribed");
    } finally {
      browser.cleanup();
    }

    let unsubscribed = false;
    const subscription: FakeSubscription = {
      endpoint: "https://push.example.test/send/old",
      toJSON: () => ({ endpoint: "https://push.example.test/send/old", keys: { p256dh: "cA", auth: "YQ" } }),
      unsubscribe: async () => {
        unsubscribed = true;
        return true;
      },
    };
    const already = installFakeBrowser({ permission: "granted", existingSubscription: subscription });
    try {
      const { getPushDeviceState } = await import("../push");
      expect(await getPushDeviceState()).toBe("subscribed");
      expect(await unsubscribeThisDevice()).toBe("unsubscribed");
      const del = already.calls.find((call) => call.method === "DELETE");
      expect(del?.url).toBe(
        `/api/push/subscriptions?endpoint=${encodeURIComponent(subscription.endpoint)}`,
      );
      expect(unsubscribed).toBe(true);
    } finally {
      already.cleanup();
    }
  });
});
