import * as bunTest from "bun:test";
import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import "@/core/ui/__tests__/dom";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";

/*
 * Stesso rimedio di `instanceSettingsPanel.test.tsx`: Radix va importato dopo `dom.ts`.
 */
const reqDialog = createRequire(import.meta.resolve("@radix-ui/react-dialog"));
const uleDir = fs.realpathSync(
  path.dirname(reqDialog.resolve("@radix-ui/react-use-layout-effect/package.json")),
);
const mockModule = (
  bunTest as unknown as {
    mock?: { module: (id: string, factory: () => unknown) => void };
  }
).mock?.module;
mockModule?.(path.join(uleDir, "dist", "index.mjs"), () => ({ useLayoutEffect }));
mockModule?.(path.join(uleDir, "dist", "index.js"), () => ({ useLayoutEffect }));

const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { MemoryRouter } = await import("react-router-dom");
const { ToastProvider } = await import("@/core/ui");
const { createRoot } = await import("react-dom/client");
const { ANON_USER, instancesKeys } = await import("@/core/data");
const { InstanceSecretsSection } = await import("../InstanceSecretsSection");

/**
 * I **segreti dell'istanza** (ticket 208) nel pannello Impostazioni → Istanza.
 *
 * Cosa deve essere vero: si vedono le chiavi **dichiarate dal plugin** con etichetta e stato
 * («Configurato» / «Non configurato»), il **valore non torna mai indietro** (non si mostra,
 * il campo si svuota dopo il salvataggio, non compare nel DOM), il salvataggio è un `PUT`
 * con `{ value }`, l'eliminazione chiede conferma, e l'errore del server (per esempio
 * `SECRETS_KEY` assente) si legge così com'è.
 *
 * Come `instanceSettingsPanel.test.tsx`: nessuna sessione, la cache è seminata (la query è
 * spenta per l'anonimo) e le mutazioni partono davvero contro un fetch finto.
 */

type InstanceSecretDto = import("../api").InstanceSecretDto;

const ISTANZA_ID = "inst-1";

const SEGRETI: InstanceSecretDto[] = [
  {
    key: "session",
    label: "Sessione YouTube Music",
    set: true,
    updatedAt: "2026-12-17T10:00:00.000Z",
  },
  { key: "apiKey", label: "Chiave API", set: false, updatedAt: null },
];

let radice: Root | null = null;
const originalFetch = globalThis.fetch;

function risposta(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

interface Chiamata {
  url: string;
  method: string;
  body?: string;
}

function serverFinto(opzioni: { erroreSalvataggio?: { status: number; message: string } } = {}) {
  const stato = { segreti: SEGRETI.map((s) => ({ ...s })) };
  const chiamate: Chiamata[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? init.body : undefined;
    chiamate.push({ url, method, ...(body !== undefined ? { body } : {}) });
    const base = `/api/v1/instances/${ISTANZA_ID}/secrets`;

    if (method === "PUT" && url.startsWith(`${base}/`)) {
      const key = decodeURIComponent(url.slice(`${base}/`.length));
      if (opzioni.erroreSalvataggio) {
        return risposta(opzioni.erroreSalvataggio.status, {
          message: opzioni.erroreSalvataggio.message,
        });
      }
      const valore = (JSON.parse(body ?? "{}") as { value: string }).value;
      // Il server non rimanda indietro il valore, e nemmeno lo tiene in chiaro: qui si
      // registra solo che è arrivato (lo asserisce il test sulle chiamate).
      expect(valore.length > 0).toBe(true);
      const aggiornato: InstanceSecretDto = {
        key,
        label: stato.segreti.find((s) => s.key === key)?.label ?? key,
        set: true,
        updatedAt: "2026-12-18T09:30:00.000Z",
      };
      stato.segreti = stato.segreti.map((s) => (s.key === key ? aggiornato : s));
      return risposta(200, { secret: aggiornato });
    }

    if (method === "DELETE" && url.startsWith(`${base}/`)) {
      const key = decodeURIComponent(url.slice(`${base}/`.length));
      const azzerato: InstanceSecretDto = {
        key,
        label: stato.segreti.find((s) => s.key === key)?.label ?? key,
        set: false,
        updatedAt: null,
      };
      stato.segreti = stato.segreti.map((s) => (s.key === key ? azzerato : s));
      return risposta(200, { secret: azzerato });
    }

    return risposta(404, { message: "non trovato" });
  }) as typeof fetch;
  return { chiamate, stato };
}

function monta(segreti: InstanceSecretDto[] = SEGRETI) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  client.setQueryData(instancesKeys.secrets(ANON_USER, ISTANZA_ID), segreti);
  const contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  radice = createRoot(contenitore);
  act(() =>
    radice!.render(
      <MemoryRouter>
        <QueryClientProvider client={client}>
          <ToastProvider>
            <InstanceSecretsSection instanceId={ISTANZA_ID} />
          </ToastProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    ),
  );
  return { host: contenitore };
}

const attesa = (ms = 30) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

const clicca = (el: Element) => {
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
};

function bottone(host: ParentNode, testo: string): HTMLButtonElement {
  const trovato = [...host.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(testo),
  );
  if (!trovato) throw new Error(`Bottone "${testo}" non trovato`);
  return trovato;
}

function bottoneConAria(host: ParentNode, ariaLabel: string): HTMLButtonElement {
  const trovato = [...host.querySelectorAll("button")].find(
    (b) => b.getAttribute("aria-label") === ariaLabel,
  );
  if (!trovato) throw new Error(`Bottone con aria-label "${ariaLabel}" non trovato`);
  return trovato;
}

function scrivi(input: HTMLInputElement, valore: string) {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )!.set!;
  act(() => {
    setter.call(input, valore);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** Il campo del valore di un segreto, trovato dalla sua `<label>` associata. */
function campoDelSegreto(host: ParentNode, label: string): HTMLInputElement {
  const labelEl = [...host.querySelectorAll("label")].find(
    (l) => l.textContent === label,
  );
  if (!labelEl) throw new Error(`Label "${label}" non trovata`);
  const id = labelEl.getAttribute("for");
  const input = id ? document.getElementById(id) : null;
  if (!input) throw new Error(`Input associato a "${label}" non trovato`);
  return input as HTMLInputElement;
}

/** La riga (`<li>`) di un segreto: il bottone «Salva segreto» è quello di quella riga. */
function rigaDelSegreto(host: ParentNode, label: string): HTMLElement {
  const li = campoDelSegreto(host, label).closest("li");
  if (!li) throw new Error(`Riga del segreto "${label}" non trovata`);
  return li as HTMLElement;
}

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
  globalThis.fetch = originalFetch;
});

describe("InstanceSecretsSection", () => {
  test("elenca le chiavi dichiarate con etichetta e stato, mai il valore", async () => {
    serverFinto();
    const { host } = monta();
    await attesa();

    expect(host.textContent).toContain("Segreti");
    expect(host.textContent).toContain("Sessione YouTube Music");
    expect(host.textContent).toContain("Configurato");
    expect(host.textContent).toContain("Chiave API");
    expect(host.textContent).toContain("Non configurato");
    // La data dell'ultima scrittura del segreto configurato.
    expect(host.textContent).toContain("Scritto il");

    // Il campo valore è una password, non un testo in chiaro, e vuoto: il valore non c'è.
    const campo = campoDelSegreto(host, "Valore di «Sessione YouTube Music»");
    expect(campo.type).toBe("password");
    expect(campo.getAttribute("autocomplete")).toBe("new-password");
    expect(campo.value).toBe("");
    // L'etichetta è associata: nessun `placeholder` come unica etichetta.
    expect(campo.getAttribute("placeholder")).toBeNull();

    // Solo il segreto configurato si può eliminare.
    expect(bottoneConAria(host, "Elimina il segreto Sessione YouTube Music")).not.toBeNull();
    expect(
      [...host.querySelectorAll("button")].some(
        (b) => b.getAttribute("aria-label") === "Elimina il segreto Chiave API",
      ),
    ).toBe(false);
  });

  test("salva: PUT con il valore, poi il campo si svuota e il valore non compare nel DOM", async () => {
    const server = serverFinto();
    const { host } = monta(SEGRETI.map((s) => ({ ...s, set: false, updatedAt: null })));
    await attesa();

    const valoreSegreto = "valore-molto-segreto-123";
    const campo = campoDelSegreto(host, "Valore di «Chiave API»");
    // Vuoto: non si salva niente.
    const salva = bottone(rigaDelSegreto(host, "Valore di «Chiave API»"), "Salva segreto");
    expect(salva.disabled).toBe(true);

    scrivi(campo, valoreSegreto);
    expect(salva.disabled).toBe(false);
    clicca(salva);
    await attesa();

    const put = server.chiamate.filter((c) => c.method === "PUT");
    expect(put).toHaveLength(1);
    expect(put[0]!.url).toBe(`/api/v1/instances/${ISTANZA_ID}/secrets/apiKey`);
    expect(JSON.parse(put[0]!.body!)).toEqual({ value: valoreSegreto });

    // Il campo si svuota e il valore non è rimasto da nessuna parte nel DOM.
    expect(campoDelSegreto(host, "Valore di «Chiave API»").value).toBe("");
    expect(host.innerHTML).not.toContain(valoreSegreto);
    expect(host.textContent).toContain("Segreto salvato.");
    // La voce aggiornata dal server dice che ora è configurato.
    expect(host.textContent).toContain("Configurato");
  });

  test("se il server rifiuta (SECRETS_KEY assente), mostra il suo messaggio", async () => {
    serverFinto({
      erroreSalvataggio: {
        status: 500,
        message: "Segreti non configurati: manca SECRETS_KEY nel .env",
      },
    });
    const { host } = monta(SEGRETI.map((s) => ({ ...s, set: false, updatedAt: null })));
    await attesa();

    const campo = campoDelSegreto(host, "Valore di «Chiave API»");
    scrivi(campo, "qualcosa");
    clicca(bottone(rigaDelSegreto(host, "Valore di «Chiave API»"), "Salva segreto"));
    await attesa();

    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      "Segreti non configurati: manca SECRETS_KEY nel .env",
    );
    // Il valore non è stato buttato via: si può riprovare senza riscriverlo.
    expect(campoDelSegreto(host, "Valore di «Chiave API»").value).toBe("qualcosa");
  });

  test("elimina: conferma a due tempi, poi DELETE e la voce torna «Non configurato»", async () => {
    const server = serverFinto();
    const { host } = monta();
    await attesa();

    const elimina = bottoneConAria(host, "Elimina il segreto Sessione YouTube Music");
    clicca(elimina);
    await attesa();

    // Primo clic: chiede conferma, niente DELETE.
    expect(server.chiamate.filter((c) => c.method === "DELETE")).toHaveLength(0);
    expect(bottone(host, "Elimina?").getAttribute("aria-label")).toBe(
      "Conferma l'eliminazione del segreto Sessione YouTube Music",
    );

    clicca(bottone(host, "Elimina?"));
    await attesa();

    const del = server.chiamate.filter((c) => c.method === "DELETE");
    expect(del).toHaveLength(1);
    expect(del[0]!.url).toBe(`/api/v1/instances/${ISTANZA_ID}/secrets/session`);
    expect(host.textContent).toContain("Segreto eliminato.");
    expect(host.textContent).not.toContain("Configurato");
    // Il bottone elimina sparisce: non c'è più niente da azzerare.
    expect(
      [...host.querySelectorAll("button")].some((b) =>
        b.getAttribute("aria-label")?.startsWith("Elimina il segreto"),
      ),
    ).toBe(false);
  });

  test("senza segreti dichiarati lo dice, invece di mostrare una lista vuota", async () => {
    serverFinto();
    const { host } = monta([]);
    await attesa();

    expect(host.textContent).toContain("Questa app non dichiara segreti.");
    expect(host.querySelectorAll("input")).toHaveLength(0);
  });
});
