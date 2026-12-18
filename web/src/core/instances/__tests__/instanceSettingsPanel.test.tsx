import * as bunTest from "bun:test";
import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import "@/core/ui/__tests__/dom";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";

/*
 * Stesso rimedio di `settingsDialog.test.tsx`: se un test precedente ha importato Radix
 * prima che `dom.ts` registrasse `document`, il dialog non compare nel DOM.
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
const { useInstancesQuery } = await import("../queries");
const { InstanceSettingsPanel } = await import("../InstanceSettingsPanel");

/**
 * Le impostazioni dell'istanza (ticket 176): il **titolare** rinomina, aggiunge/toglie
 * agenti (almeno uno), aggiunge scegliendo fra gli utenti registrati (ricerca per nome o
 * email), toglie membri, passa il titolo e cancella l'istanza con una conferma a parole.
 * Il **membro semplice** vede gli stessi dati in sola lettura, senza bottoni di
 * amministrazione e senza scaricare l'elenco degli utenti.
 *
 * Il pannello si monta dentro un guscio minimo che gli passa l'istanza dalla cache — la
 * stessa sorgente di `AppWorkspace` (`useInstancesQuery`): così le mutazioni, che
 * aggiornano e invalidano quella chiave, si vedono davvero come in produzione. La sessione
 * non c'è (chiave dell'anonimo, come `notificationsPopup.test.tsx`): le query sono spente e
 * i dati arrivano dal seed; le mutazioni invece partono e le registra il server finto.
 */

type InstanceDto = import("../api").InstanceDto;
type InstanceMemberDto = import("../api").InstanceMemberDto;
type UserSummaryDto = import("../api").UserSummaryDto;

const ISTANZA_ID = "inst-1";
const APP = "fitness";

const DEFINIZIONI = [
  { id: "gym-coach", name: "Coach" },
  { id: "dietitian", name: "Nutrizionista" },
];

function istanza(over: Partial<InstanceDto> = {}): InstanceDto {
  return {
    id: ISTANZA_ID,
    appId: APP,
    name: "Palestra",
    role: "owner",
    agents: [
      { agentId: "gym-coach", name: null, sort: 0 },
      { agentId: "dietitian", name: null, sort: 1 },
    ],
    createdAt: "2026-12-16T10:00:00.000Z",
    ...over,
  };
}

const MEMBRI: InstanceMemberDto[] = [
  { userId: "u-anna", name: "Anna", email: "anna@example.it", role: "owner" },
  { userId: "u-bruno", name: "Bruno", email: "bruno@example.it", role: "member" },
];

const UTENTI: UserSummaryDto[] = [
  { id: "u-anna", name: "Anna", email: "anna@example.it" },
  { id: "u-bruno", name: "Bruno", email: "bruno@example.it" },
  { id: "u-carlo", name: "Carlo", email: "carlo@example.it" },
  { id: "u-dora", name: "Dora", email: "dora@studio.it" },
];

const SEGRETI: import("../api").InstanceSecretDto[] = [
  {
    key: "session",
    label: "Sessione YouTube Music",
    set: true,
    updatedAt: "2026-12-17T10:00:00.000Z",
  },
];

let radice: Root | null = null;
const originalFetch = globalThis.fetch;
const originalConfirm = window.confirm;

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

function serverFinto(
  opzioni: {
    istanzaIniziale?: InstanceDto;
    membri?: InstanceMemberDto[];
    erroreRinomina?: string;
    erroreCancellazione?: string;
  } = {},
) {
  const stato = {
    istanza: opzioni.istanzaIniziale ?? istanza(),
    membri: [...(opzioni.membri ?? MEMBRI)],
  };
  const chiamate: Chiamata[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? init.body : undefined;
    chiamate.push({
      url,
      method,
      ...(body !== undefined ? { body } : {}),
    });
    const base = `/api/v1/instances/${ISTANZA_ID}`;

    if (url === base && method === "PATCH") {
      const patch = JSON.parse(body ?? "{}") as { name?: string; ownerId?: string };
      if (patch.name !== undefined) {
        if (opzioni.erroreRinomina) {
          return risposta(400, { message: opzioni.erroreRinomina });
        }
        stato.istanza = { ...stato.istanza, name: patch.name };
      }
      if (patch.ownerId !== undefined) {
        stato.membri = stato.membri.map((membro) =>
          membro.userId === patch.ownerId
            ? { ...membro, role: "owner" }
            : membro.role === "owner"
              ? { ...membro, role: "member" }
              : membro,
        );
        // Il server risponde con l'istanza vista da chi ha passato il titolo.
        stato.istanza = { ...stato.istanza, role: "member" };
      }
      return risposta(200, stato.istanza);
    }

    if (url === base && method === "DELETE") {
      if (opzioni.erroreCancellazione) {
        return risposta(403, { message: opzioni.erroreCancellazione });
      }
      return risposta(200, { ok: true });
    }

    if (url === `${base}/agents` && method === "POST") {
      const { agentId } = JSON.parse(body ?? "{}") as { agentId: string };
      if (!stato.istanza.agents.some((a) => a.agentId === agentId)) {
        const sort =
          stato.istanza.agents.reduce((max, a) => Math.max(max, a.sort), -1) + 1;
        stato.istanza = {
          ...stato.istanza,
          agents: [...stato.istanza.agents, { agentId, name: null, sort }],
        };
      }
      return risposta(201, { agents: stato.istanza.agents });
    }

    if (url.startsWith(`${base}/agents/`) && method === "DELETE") {
      const agentId = decodeURIComponent(url.slice(`${base}/agents/`.length));
      stato.istanza = {
        ...stato.istanza,
        agents: stato.istanza.agents.filter((a) => a.agentId !== agentId),
      };
      return risposta(200, { agents: stato.istanza.agents });
    }

    if (url === `${base}/members` && method === "POST") {
      const { userId } = JSON.parse(body ?? "{}") as { userId: string };
      const utente = UTENTI.find((u) => u.id === userId)!;
      const membro: InstanceMemberDto = {
        userId: utente.id,
        name: utente.name,
        email: utente.email,
        role: "member",
      };
      stato.membri = [...stato.membri, membro];
      return risposta(201, { member: membro });
    }

    if (url.startsWith(`${base}/members/`) && method === "DELETE") {
      const userId = decodeURIComponent(url.slice(`${base}/members/`.length));
      stato.membri = stato.membri.filter((m) => m.userId !== userId);
      return risposta(200, { ok: true });
    }

    // I segreti (ticket 208): il pannello li chiede solo al titolare.
    if (url === `${base}/secrets` && method === "GET") {
      return risposta(200, { secrets: [] });
    }

    return risposta(404, { message: "non trovato" });
  }) as typeof fetch;
  return { chiamate, stato };
}

/** Il guscio minimo: l'istanza viene dalla cache, come in `AppWorkspace`. */
function Guscio({
  instanceId,
  onDeleted,
}: {
  instanceId: string;
  onDeleted: (id: string) => void;
}) {
  const { data } = useInstancesQuery(APP);
  const instance = data?.find((item) => item.id === instanceId);
  if (!instance) return <p>istanza sparita</p>;
  return (
    <InstanceSettingsPanel
      instance={instance}
      agents={DEFINIZIONI}
      onDeleted={onDeleted}
    />
  );
}

function monta(instance: InstanceDto = istanza()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  client.setQueryData(instancesKeys.byApp(ANON_USER, instance.appId), [instance]);
  client.setQueryData(instancesKeys.members(ANON_USER, instance.id), MEMBRI);
  client.setQueryData(instancesKeys.users(ANON_USER), UTENTI);
  // I segreti dichiarati dall'app (il pannello li mostra solo al titolare).
  client.setQueryData(instancesKeys.secrets(ANON_USER, instance.id), SEGRETI);
  const cancellate: string[] = [];
  const contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  radice = createRoot(contenitore);
  act(() =>
    radice!.render(
      <MemoryRouter>
        <QueryClientProvider client={client}>
          <ToastProvider>
            <Guscio
              instanceId={instance.id}
              onDeleted={(id) => {
                cancellate.push(id);
              }}
            />
          </ToastProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    ),
  );
  return { host: contenitore, cancellate, client };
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

function bottoneConAriaOPzionale(
  host: ParentNode,
  ariaLabel: string,
): HTMLButtonElement | null {
  return (
    [...host.querySelectorAll("button")].find(
      (b) => b.getAttribute("aria-label") === ariaLabel,
    ) ?? null
  );
}

/** `Input` controllato: React vuole il setter nativo per registrare il cambio. */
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

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
  globalThis.fetch = originalFetch;
  window.confirm = originalConfirm;
});

describe("InstanceSettingsPanel — titolare", () => {
  test("rinomina: il Salva si accende solo col nome cambiato e chiama PATCH", async () => {
    const server = serverFinto();
    const { host } = monta();
    await attesa();

    const input = host.querySelector<HTMLInputElement>('input:not([type="search"])')!;
    expect(input.value).toBe("Palestra");
    const salva = bottone(host, "Salva");
    expect(salva.disabled).toBe(true);

    // Stesso nome (con spazi attorno): non è una modifica.
    scrivi(input, "  Palestra  ");
    expect(salva.disabled).toBe(true);

    scrivi(input, "  Palestra di casa  ");
    expect(salva.disabled).toBe(false);
    clicca(salva);
    await attesa();

    const patch = server.chiamate.filter((c) => c.method === "PATCH");
    expect(patch).toHaveLength(1);
    expect(patch[0]!.url).toBe(`/api/v1/instances/${ISTANZA_ID}`);
    expect(JSON.parse(patch[0]!.body!)).toEqual({ name: "Palestra di casa" });
    // La lista è stata aggiornata dalla risposta del server: l'input mostra il nome nuovo.
    expect(host.querySelector<HTMLInputElement>('input:not([type="search"])')!.value).toBe(
      "Palestra di casa",
    );
  });

  test("titolare: la sezione Segreti c'è e mostra le chiavi dichiarate dall'app", async () => {
    serverFinto();
    const { host } = monta();
    await attesa();

    expect(host.textContent).toContain("Segreti");
    expect(host.textContent).toContain("Sessione YouTube Music");
    expect(host.textContent).toContain("Configurato");
  });

  test("se il server rifiuta la rinomina, il messaggio resta nel pannello", async () => {
    serverFinto({ erroreRinomina: "Nome non valido" });
    const { host } = monta();
    await attesa();

    scrivi(host.querySelector<HTMLInputElement>('input:not([type="search"])')!, "X");
    clicca(bottone(host, "Salva"));
    await attesa();

    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Nome non valido");
  });

  test("agenti: aggiunge fra le definizioni dell'app e toglie; con un agente solo il togli è spento", async () => {
    const iniziale = istanza({
      agents: [{ agentId: "gym-coach", name: null, sort: 0 }],
    });
    const server = serverFinto({ istanzaIniziale: iniziale });
    const { host } = monta(iniziale);
    await attesa();

    // Le definizioni dell'app: Coach c'è, Nutrizionista si può aggiungere.
    expect(bottoneConAria(host, "Togli Coach").disabled).toBe(true);
    expect(host.textContent).toContain("Serve almeno un agente.");

    clicca(bottoneConAria(host, "Aggiungi Nutrizionista"));
    await attesa();

    const post = server.chiamate.filter((c) => c.method === "POST");
    expect(post).toHaveLength(1);
    expect(post[0]!.url).toBe(`/api/v1/instances/${ISTANZA_ID}/agents`);
    expect(JSON.parse(post[0]!.body!)).toEqual({ agentId: "dietitian" });

    // Aggiornata la lista, ora sono due: si può togliere e non resta niente da aggiungere.
    expect(bottoneConAria(host, "Togli Coach").disabled).toBe(false);
    expect(bottoneConAria(host, "Togli Nutrizionista")).not.toBeNull();
    expect(host.textContent).toContain("Ci sono già tutti gli agenti dell'app.");
    expect(host.textContent).not.toContain("Serve almeno un agente.");

    clicca(bottoneConAria(host, "Togli Nutrizionista"));
    await attesa();

    const del = server.chiamate.filter((c) => c.method === "DELETE");
    expect(del).toHaveLength(1);
    expect(del[0]!.url).toBe(`/api/v1/instances/${ISTANZA_ID}/agents/dietitian`);
    expect(bottoneConAria(host, "Aggiungi Nutrizionista")).not.toBeNull();
    expect(bottoneConAria(host, "Togli Coach").disabled).toBe(true);
  });

  test("membri: nome, email e ruolo; il titolare non ha il togli; aggiunge con ricerca per nome o email", async () => {
    const server = serverFinto();
    const { host } = monta();
    await attesa();

    // Lista dei membri: nome, email e ruolo; il titolare non si toglie.
    expect(host.textContent).toContain("Anna");
    expect(host.textContent).toContain("anna@example.it");
    expect(host.textContent).toContain("Titolare");
    expect(host.textContent).toContain("bruno@example.it");
    expect(host.textContent).toContain("Membro");
    expect(bottoneConAriaOPzionale(host, "Togli Anna")).toBeNull();
    expect(bottoneConAria(host, "Togli Bruno")).not.toBeNull();

    // Il picker propone solo chi non è già membro.
    const cerca = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    expect(bottoneConAria(host, "Aggiungi Carlo")).not.toBeNull();
    expect(bottoneConAria(host, "Aggiungi Dora")).not.toBeNull();
    expect(bottoneConAriaOPzionale(host, "Aggiungi Anna")).toBeNull();
    expect(bottoneConAriaOPzionale(host, "Aggiungi Bruno")).toBeNull();

    // Ricerca per nome e per email.
    scrivi(cerca, "carl");
    expect(bottoneConAria(host, "Aggiungi Carlo")).not.toBeNull();
    expect(bottoneConAriaOPzionale(host, "Aggiungi Dora")).toBeNull();

    scrivi(cerca, "dora@studio.it");
    expect(bottoneConAria(host, "Aggiungi Dora")).not.toBeNull();
    expect(bottoneConAriaOPzionale(host, "Aggiungi Carlo")).toBeNull();

    scrivi(cerca, "nessuno-con-questo-nome");
    expect(host.textContent).toContain("Nessun utente trovato.");

    scrivi(cerca, "carlo");
    clicca(bottoneConAria(host, "Aggiungi Carlo"));
    await attesa();

    const post = server.chiamate.filter((c) => c.method === "POST");
    expect(post).toHaveLength(1);
    expect(post[0]!.url).toBe(`/api/v1/instances/${ISTANZA_ID}/members`);
    expect(JSON.parse(post[0]!.body!)).toEqual({ userId: "u-carlo" });

    // Carlo è nella lista dei membri e non è più fra i candidati.
    expect(host.textContent).toContain("carlo@example.it");
    expect(bottoneConAriaOPzionale(host, "Aggiungi Carlo")).toBeNull();

    // Togliere un membro: DELETE sulla rotta giusta, e la riga sparisce.
    clicca(bottoneConAria(host, "Togli Bruno"));
    await attesa();
    const del = server.chiamate.filter((c) => c.method === "DELETE");
    expect(del).toHaveLength(1);
    expect(del[0]!.url).toBe(`/api/v1/instances/${ISTANZA_ID}/members/u-bruno`);
    expect(host.textContent).not.toContain("bruno@example.it");
  });

  test("passa il titolo: conferma a parole, PATCH con ownerId e il pannello diventa in sola lettura", async () => {
    const server = serverFinto();
    const { host } = monta();
    await attesa();

    clicca(bottoneConAria(host, "Rendi titolare Bruno"));
    await attesa();

    const conferma = document.body.querySelector('[role="alertdialog"]')!;
    expect(conferma).not.toBeNull();
    expect(conferma.textContent).toContain("Passare il titolo?");
    expect(conferma.textContent).toContain("Bruno");
    // Prima della conferma non è partito niente.
    expect(server.chiamate.filter((c) => c.method !== "GET")).toHaveLength(0);

    clicca(bottone(conferma, "Passa il titolo"));
    await attesa();

    const patch = server.chiamate.filter((c) => c.method === "PATCH");
    expect(patch).toHaveLength(1);
    expect(JSON.parse(patch[0]!.body!)).toEqual({ ownerId: "u-bruno" });
    // La risposta dice che chi ha passato il titolo ora è membro: niente più comandi.
    expect(host.textContent).not.toContain("Cancella istanza");
    expect(bottoneConAriaOPzionale(host, "Rendi titolare Bruno")).toBeNull();
  });

  test("cancella istanza: conferma in un dialogo a parole (mai window.confirm), poi DELETE e onDeleted", async () => {
    const server = serverFinto();
    let confermeNative = 0;
    window.confirm = () => {
      confermeNative += 1;
      return true;
    };
    const { host, cancellate } = monta();
    await attesa();

    clicca(bottone(host, "Cancella istanza"));
    await attesa();

    const dialogo = document.body.querySelector('[role="alertdialog"]')!;
    expect(dialogo).not.toBeNull();
    expect(dialogo.textContent).toContain("Cancellare questa istanza?");
    expect(dialogo.textContent).toContain("Palestra");
    expect(dialogo.textContent).toContain("Non si può annullare.");
    expect(server.chiamate.filter((c) => c.method === "DELETE")).toHaveLength(0);
    expect(cancellate).toEqual([]);
    expect(confermeNative).toBe(0);

    // Annullare non cancella niente.
    clicca(bottone(dialogo, "Annulla"));
    await attesa();
    expect(server.chiamate.filter((c) => c.method === "DELETE")).toHaveLength(0);
    expect(cancellate).toEqual([]);

    // Riprovare e confermare: DELETE e il genitore porta altrove.
    clicca(bottone(host, "Cancella istanza"));
    await attesa();
    const secondo = document.body.querySelector('[role="alertdialog"]')!;
    clicca(bottone(secondo, "Cancella per sempre"));
    await attesa();

    const del = server.chiamate.filter((c) => c.method === "DELETE");
    expect(del).toHaveLength(1);
    expect(del[0]!.url).toBe(`/api/v1/instances/${ISTANZA_ID}`);
    expect(cancellate).toEqual([ISTANZA_ID]);
    expect(confermeNative).toBe(0);
  });

  test("se il server rifiuta la cancellazione, l'errore resta nel pannello e onDeleted non parte", async () => {
    serverFinto({ erroreCancellazione: "Solo il titolare può cancellare l'istanza" });
    // Il pannello è del titolare, ma il server può sempre dire no: qui risponde 403.
    const { host, cancellate } = monta();
    await attesa();

    // Con `role: "member"` il bottone non esiste: si monta da titolare e si forza il 403.
    clicca(bottone(host, "Cancella istanza"));
    await attesa();
    const dialogo = document.body.querySelector('[role="alertdialog"]')!;
    clicca(bottone(dialogo, "Cancella per sempre"));
    await attesa();

    expect(cancellate).toEqual([]);
    expect(host.textContent).toContain("Solo il titolare può cancellare l'istanza");
  });
});

describe("InstanceSettingsPanel — membro semplice", () => {
  test("vede nome, agenti e membri in sola lettura: nessun bottone di amministrazione", async () => {
    const server = serverFinto();
    const { host } = monta(istanza({ role: "member" }));
    await attesa();

    // I dati ci sono: nome, agenti, membri con ruoli.
    expect(host.textContent).toContain("Palestra");
    expect(host.textContent).toContain("Coach");
    expect(host.textContent).toContain("Nutrizionista");
    expect(host.textContent).toContain("Anna");
    expect(host.textContent).toContain("anna@example.it");
    expect(host.textContent).toContain("Titolare");
    expect(host.textContent).toContain("bruno@example.it");
    expect(host.textContent).toContain("Membro");

    // Nessun comando di amministrazione.
    expect(host.querySelector("form")).toBeNull();
    expect(host.querySelectorAll('input[type="search"]')).toHaveLength(0);
    expect(host.querySelectorAll("button")).toHaveLength(0);
    expect(host.textContent).not.toContain("Cancella istanza");
    expect(host.textContent).not.toContain("Aggiungi un agente");
    expect(host.textContent).not.toContain("Aggiungi un membro");
    expect(host.textContent).not.toContain("Serve almeno un agente.");

    // E non si scarica l'elenco degli utenti registrati: non serve a un membro.
    expect(server.chiamate.filter((c) => c.url.includes("/users"))).toHaveLength(0);
    // Né i segreti dell'istanza: la sezione non esiste per un membro (il server drebbe 403).
    expect(host.textContent).not.toContain("Segreti");
    expect(server.chiamate.filter((c) => c.url.includes("/secrets"))).toHaveLength(0);
  });
});
