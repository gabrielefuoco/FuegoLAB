import { afterEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";

const { MemoryRouter, Route, Routes } = await import("react-router-dom");
const { AuthProvider } = await import("@/core/auth/AuthContext");
const { LoginPage } = await import("../LoginPage");
const { createRoot } = await import("react-dom/client");

let radice: Root | null = null;
const originalFetch = globalThis.fetch;

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function click(el: Element) {
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

async function attendi(ms = 30) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

function mountLogin() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  radice = createRoot(host);

  act(() =>
    radice!.render(
      <MemoryRouter initialEntries={["/login"]}>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/" element={<p>home-autenticata</p>} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    ),
  );
  return { host };
}

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
  globalThis.fetch = originalFetch;
});

describe("LoginPage", () => {
  test("mostra identità FuegoLAB, form di accesso, e passa a registrazione rispettando signupMode", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/get-session")) return jsonResponse(200, null);
      if (url.includes("/api/config")) return jsonResponse(200, { signupMode: "open" });
      return jsonResponse(404, {});
    }) as typeof fetch;

    const { host } = mountLogin();
    await attendi(30);

    expect(host.textContent).toContain("FuegoLAB");
    expect(host.querySelector("h1")?.textContent).toBe("Accedi");
    expect(host.querySelector("#auth-email")).not.toBeNull();
    expect(host.querySelector("#auth-password")).not.toBeNull();
    expect(host.querySelector("#auth-name")).toBeNull();

    // Passa a Registrati: con signupMode="open" il codice invito resta nascosto.
    const signupTab = [...host.querySelectorAll('[role="tab"]')].find((el) =>
      el.textContent?.includes("Registrati"),
    )!;
    click(signupTab);
    await attendi(15);

    expect(host.querySelector("h1")?.textContent).toBe("Crea account");
    expect(host.querySelector("#auth-name")).not.toBeNull();
    expect(host.querySelector("#auth-invite")).toBeNull();
  });

  test("con signupMode='invite' mostra il campo codice invito in registrazione", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/get-session")) return jsonResponse(200, null);
      if (url.includes("/api/config")) return jsonResponse(200, { signupMode: "invite" });
      return jsonResponse(404, {});
    }) as typeof fetch;

    const { host } = mountLogin();
    await attendi(30);

    const signupTab = [...host.querySelectorAll('[role="tab"]')].find((el) =>
      el.textContent?.includes("Registrati"),
    )!;
    click(signupTab);
    await attendi(15);

    expect(host.querySelector("#auth-invite")).not.toBeNull();
    const inviteInput = host.querySelector<HTMLInputElement>("#auth-invite")!;
    expect(inviteInput.placeholder.length <= 20).toBe(true);
  });
});
