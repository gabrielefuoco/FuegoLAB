import * as bunTest from "bun:test";
import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import "../../../../web/src/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/core/ui";
import { TripsPanel } from "../components/TripsPanel";
import type { TripDay, TripDocument, TripStage } from "../../types";

// Radix congela `useLayoutEffect` a no-op se un test precedente ha importato un modulo React
// prima che `dom.ts` registrasse `document`: stesso rimedio di `preview.test.tsx`. Il pacchetto
// è una dipendenza di `web`, non del plugin: si risolve da lì.
const requireDaWeb = createRequire(
  new URL("../../../../web/package.json", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"),
);
const reqDialog = createRequire(requireDaWeb.resolve("@radix-ui/react-dialog"));
const uleDir = fs.realpathSync(
  path.dirname(reqDialog.resolve("@radix-ui/react-use-layout-effect/package.json")),
);
const mockModule = (
  bunTest as unknown as {
    mock?: { module: (id: string, factory: () => unknown) => void };
  }
).mock?.module;
const useLayoutEffectMock = await import("react").then((mod) => mod.useLayoutEffect);
mockModule?.(path.join(uleDir, "dist", "index.mjs"), () => ({ useLayoutEffect: useLayoutEffectMock }));
mockModule?.(path.join(uleDir, "dist", "index.js"), () => ({ useLayoutEffect: useLayoutEffectMock }));

if (typeof Element !== "undefined") {
  const proto = Element.prototype as unknown as Record<string, unknown>;
  if (typeof proto.hasPointerCapture !== "function") proto.hasPointerCapture = () => false;
  if (typeof proto.setPointerCapture !== "function") proto.setPointerCapture = () => {};
  if (typeof proto.releasePointerCapture !== "function") proto.releasePointerCapture = () => {};
  if (typeof proto.scrollIntoView !== "function") proto.scrollIntoView = () => {};
}

const { createRoot } = await import("react-dom/client");
const { StageWalletSheet } = await import("../components/StageWalletSheet");
const { CsvImportSheet } = await import("../components/CsvImportSheet");

/**
 * La vista Viaggio (ticket 179) montata su DOM vero: timeline di giorni e tappe, mappa
 * (spazio del 214), wallet dei documenti e import CSV.
 */

let radice: Root | null = null;
const fetchOriginale = globalThis.fetch;

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
  globalThis.fetch = fetchOriginale;
});

function monta(nodo: React.ReactNode): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  radice = createRoot(host);
  act(() =>
    radice!.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <TooltipProvider>{nodo}</TooltipProvider>
      </QueryClientProvider>,
    ),
  );
  return host;
}

function clicca(el: Element) {
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

async function attendi(condizione: () => boolean, timeoutMs = 3000): Promise<void> {
  const scadenza = Date.now() + timeoutMs;
  while (Date.now() < scadenza) {
    if (condizione()) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  throw new Error("Condizione non raggiunta");
}

function bottoneConTesto(radice: ParentNode, testo: string): HTMLButtonElement {
  const trovato = [...radice.querySelectorAll("button")].find((bottone) =>
    bottone.textContent?.includes(testo),
  );
  if (!trovato) throw new Error(`Bottone «${testo}» non trovato`);
  return trovato as HTMLButtonElement;
}

function makeDay(over: Partial<TripDay> = {}): TripDay {
  return {
    id: "d1",
    title: "Giorno 1",
    subtitle: null,
    zones: null,
    dateStr: null,
    dayName: null,
    anchorAddress: null,
    anchorLat: null,
    anchorLng: null,
    sortOrder: 0,
    createdAt: "2026-12-01T10:00:00.000Z",
    ...over,
  };
}

function makeStage(over: Partial<TripStage> = {}): TripStage {
  return {
    id: "s1",
    dayId: "d1",
    sortOrder: 0,
    timeSlot: null,
    icon: null,
    activityTitle: "Tappa",
    description: null,
    lat: null,
    lng: null,
    locationAddress: null,
    subSteps: [],
    imageUrl: null,
    createdAt: "2026-12-01T10:00:00.000Z",
    ...over,
  };
}

function makeDocument(over: Partial<TripDocument> = {}): TripDocument {
  return {
    id: "doc1",
    stageId: "s1",
    file: "inbox/biglietto.pdf",
    fileName: "biglietto.pdf",
    fileType: "application/pdf",
    createdAt: "2026-12-01T10:00:00.000Z",
    ...over,
  };
}

const giorni = [
  makeDay({ id: "d1", title: "Giorno 1", dayName: "Sabato", dateStr: "12 luglio", zones: "Kazimierz" }),
  makeDay({ id: "d2", title: "Giorno 2", sortOrder: 1 }),
];
const tappe: TripStage[] = [
  makeStage({
    id: "s1",
    dayId: "d1",
    sortOrder: 0,
    activityTitle: "Wawel",
    timeSlot: "10:00 - 12:00",
    description: "**Castello** sulla collina",
    locationAddress: "Wawel 5, Cracovia",
    subSteps: ["Comprare i biglietti", "Visitare la cappella"],
  }),
  makeStage({
    id: "s2",
    dayId: "d1",
    sortOrder: 1,
    activityTitle: "Rynek",
    timeSlot: "11:30 - 13:00",
  }),
  makeStage({ id: "s3", dayId: "d2", sortOrder: 0, activityTitle: "Kazimierz" }),
];

function pannello(over: Partial<React.ComponentProps<typeof TripsPanel>> = {}) {
  const props: React.ComponentProps<typeof TripsPanel> = {
    tripName: "Cracovia con Marco",
    days: giorni,
    stagesByDay: { d1: tappe.slice(0, 2), d2: tappe.slice(2) },
    documentsByStage: { s1: [makeDocument()] },
    loading: false,
    failed: false,
    busy: false,
    onRetry: () => {},
    onNewDay: () => {},
    onEditDay: () => {},
    onNewStage: () => {},
    onEditStage: () => {},
    onMoveStage: () => {},
    onOpenDocs: () => {},
    onImportCsv: () => {},
    ...over,
  };
  return monta(<TripsPanel {...props} />);
}

describe("TripsPanel — timeline del viaggio dell'istanza", () => {
  test("mostra il viaggio, i giorni e le tappe del giorno scelto (non quelle degli altri)", () => {
    const host = pannello();
    expect(host.textContent).toContain("Cracovia con Marco");
    expect(host.textContent).toContain("2 giorni");
    expect(host.textContent).toContain("Sabato · 12 luglio · Kazimierz");
    expect(host.textContent).toContain("Wawel");
    expect(host.textContent).toContain("Rynek");
    expect(host.textContent).not.toContain("Kazimierz e dintorni");
    // Le linguette dei giorni: due, il primo attivo (Timeline/Mappa è un'altra tablist).
    const linguette = [
      ...host.querySelectorAll('[role="tablist"][aria-label="Giorni del viaggio"] [role="tab"]'),
    ];
    expect(linguette.map((tab) => tab.textContent)).toEqual(["Giorno 1", "Giorno 2"]);
    expect(linguette[0]!.getAttribute("aria-selected")).toBe("true");
    expect(host.textContent).not.toContain("Kazimierz\n");
  });

  test("cambia giorno dalle linguette e passa il giorno selezionato alla mappa", () => {
    const host = pannello();
    clicca(bottoneConTesto(host, "Giorno 2"));
    expect(host.textContent).toContain("Kazimierz");
    expect(host.textContent).not.toContain("Wawel");

    clicca(bottoneConTesto(host, "Mappa"));
    const slot = host.querySelector('[data-map-slot="trips"]')!;
    expect(slot).not.toBeNull();
    expect(slot.getAttribute("data-selected-day")).toBe("d2");
    expect(slot.textContent).toContain("La mappa arriva col ticket 214");
    expect(slot.textContent).toContain("1 tappe nel giorno selezionato");
  });

  test("«Nuovo giorno», «Modifica giorno» e «Nuova tappa» chiamano i callback col contesto giusto", () => {
    const calls: string[] = [];
    const host = pannello({
      onNewDay: () => calls.push("newDay"),
      onEditDay: (day) => calls.push(`editDay:${day.id}`),
      onNewStage: (dayId) => calls.push(`newStage:${dayId}`),
      onImportCsv: () => calls.push("import"),
    });
    clicca(bottoneConTesto(host, "Nuovo giorno"));
    clicca(host.querySelector('button[aria-label="Modifica giorno"]')!);
    clicca(bottoneConTesto(host, "Nuova tappa"));
    clicca(host.querySelector('button[aria-label="Importa CSV"]')!);
    expect(calls).toEqual(["newDay", "editDay:d1", "newStage:d1", "import"]);
  });

  test("la tappa si apre: sotto-passi, luogo, documenti, spostamenti e sovrapposizione oraria", () => {
    const calls: string[] = [];
    const host = pannello({
      onMoveStage: (stage, direction) => calls.push(`move:${stage.id}:${direction}`),
      onOpenDocs: (stage) => calls.push(`docs:${stage.id}`),
      onEditStage: (stage) => calls.push(`edit:${stage.id}`),
    });

    const intestazioni = [...host.querySelectorAll("button[aria-expanded]")];
    expect(intestazioni).toHaveLength(2);
    expect(intestazioni[0]!.getAttribute("aria-expanded")).toBe("false");

    // Prima tappa: aperta mostra descrizione, sotto-passi, luogo, docs e i limiti di ordine.
    clicca(intestazioni[0]!);
    expect(intestazioni[0]!.getAttribute("aria-expanded")).toBe("true");
    expect(host.textContent).toContain("Comprare i biglietti");
    expect(host.textContent).toContain("Visitare la cappella");
    expect(host.textContent).toContain("Wawel 5, Cracovia");
    expect(host.textContent).toContain("Orario sovrapposto a un'altra tappa");
    const su = host.querySelector('button[aria-label="Sposta su"]') as HTMLButtonElement;
    const giu = host.querySelector('button[aria-label="Sposta giù"]') as HTMLButtonElement;
    expect(su.disabled).toBe(true);
    expect(giu.disabled).toBe(false);

    clicca(giu);
    clicca(bottoneConTesto(host, "Documenti (1)"));
    clicca(bottoneConTesto(host, "Modifica tappa"));
    expect(calls).toEqual(["move:s1:down", "docs:s1", "edit:s1"]);

    // Aprire la seconda chiude... no: ogni scheda ha il suo stato, la prima resta aperta.
    clicca(
      host.querySelectorAll('a[href^="https://www.google.com/maps/search/"]')[0]!,
    );
    expect(
      host.querySelector('a[href^="https://www.google.com/maps/search/"]')?.getAttribute("href"),
    ).toContain("Wawel%205");
  });

  test("viaggio senza giorni e giorno senza tappe: stati vuoti con il prossimo passo", () => {
    const vuoto = pannello({ days: [], stagesByDay: {}, documentsByStage: {} });
    expect(vuoto.textContent).toContain("Questo viaggio è ancora vuoto");
    expect(vuoto.textContent).toContain("importa l'itinerario da CSV");

    const senzaTappe = pannello({
      days: [makeDay()],
      stagesByDay: {},
      documentsByStage: {},
    });
    expect(senzaTappe.textContent).toContain("Nessuna tappa in questo giorno");
    expect(senzaTappe.textContent).toContain("Nessun dettaglio");
  });

  test("caricamento e errore: scheletri e «Riprova»", () => {
    const caricamento = pannello({ loading: true });
    expect(caricamento.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(caricamento.textContent).not.toContain("Cracovia con Marco");

    let riprove = 0;
    const errore = pannello({ failed: true, onRetry: () => (riprove += 1) });
    expect(errore.textContent).toContain("Impossibile caricare il viaggio");
    clicca(bottoneConTesto(errore, "Riprova"));
    expect(riprove).toBe(1);
  });
});

describe("StageWalletSheet — documenti della tappa dal workspace del viaggio", () => {
  test("elenca i documenti, naviga inbox/ e allega un file del workspace", async () => {
    const chiamate: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      chiamate.push(url);
      if (url.includes("path=inbox%2Ftickets")) {
        return new Response(
          JSON.stringify({
            path: "inbox/tickets",
            entries: [
              { name: "prenotazione.txt", path: "inbox/tickets/prenotazione.txt", type: "file", size: 12, modifiedAt: "2026-12-01T10:00:00.000Z" },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          path: "inbox",
          entries: [
            { name: "tickets", path: "inbox/tickets", type: "dir", size: 0, modifiedAt: "2026-12-01T10:00:00.000Z" },
            { name: "biglietto.pdf", path: "inbox/biglietto.pdf", type: "file", size: 2048, modifiedAt: "2026-12-01T10:00:00.000Z" },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;

    const allegati: Array<{ file: string; fileName: string; fileType: string }> = [];
    const aperti: string[] = [];
    monta(
      <StageWalletSheet
        open
        stage={tappe[0]!}
        instanceId="viaggio-a"
        documents={[makeDocument()]}
        busy={false}
        onClose={() => {}}
        onAttach={(entry) => allegati.push(entry)}
        onUpload={() => {}}
        onOpen={(doc) => aperti.push(doc.id)}
        onDelete={() => {}}
      />,
    );

    const allegatiVisibili = () =>
      [...document.body.querySelectorAll("button")].some((bottone) =>
        bottone.textContent?.includes("Allega"),
      );
    await attendi(allegatiVisibili);
    expect(document.body.textContent).toContain("biglietto.pdf");
    // La richiesta porta l'istanza: senza `?instance=` il servizio non sa quale viaggio sia.
    expect(chiamate[0]).toContain("/api/workspace?");
    expect(chiamate[0]).toContain("instanceId=viaggio-a");
    expect(chiamate[0]).toContain("appId=trips");
    expect(chiamate[0]).toContain("path=inbox");

    // Documento già allegato: si apre con l'anteprima del core.
    clicca(bottoneConTesto(document.body, "Apri"));
    expect(aperti).toEqual(["doc1"]);

    // File del workspace: «Allega» crea il documento con il path relativo del workspace.
    clicca(bottoneConTesto(document.body, "Allega"));
    expect(allegati).toEqual([
      { file: "inbox/biglietto.pdf", fileName: "biglietto.pdf", fileType: "application/pdf" },
    ]);

    // Cartella: si entra e si allega un file di testo con il mime giusto.
    clicca(bottoneConTesto(document.body, "tickets"));
    await attendi(() => (document.body.textContent ?? "").includes("prenotazione.txt"));
    expect(chiamate.some((url) => url.includes("path=inbox%2Ftickets"))).toBe(true);
    clicca(bottoneConTesto(document.body, "Allega"));
    expect(allegati[1]).toEqual({
      file: "inbox/tickets/prenotazione.txt",
      fileName: "prenotazione.txt",
      fileType: "text/plain",
    });
  });
});

describe("CsvImportSheet — import dell'itinerario", () => {
  test("legge il CSV, mostra l'anteprima e conferma le righe valide", async () => {
    const importate: unknown[] = [];
    monta(
      <CsvImportSheet
        open
        busy={false}
        onClose={() => {}}
        onImport={(rows) => importate.push(rows)}
      />,
    );

    const csv = [
      "Giorno,Ora Inizio,Titolo Tappa,Descrizione,Location",
      "1,10:00,Wawel,Castello,Wawel 5",
      "2,15:00,Rynek,,",
    ].join("\n");
    const input = document.body.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).not.toBeNull();
    const file = new File([csv], "itinerario.csv", { type: "text/csv" });
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    act(() => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });

    await attendi(() => (document.body.textContent ?? "").includes("tappe pronte"));
    expect(document.body.textContent).toContain("2 tappe pronte su 2 righe");

    clicca(bottoneConTesto(document.body, "Importa 2 tappe"));
    expect(importate).toEqual([
      [
        { rowNumber: 2, day: 1, timeSlot: "10:00", activityTitle: "Wawel", description: "Castello", location: "Wawel 5" },
        { rowNumber: 3, day: 2, timeSlot: "15:00", activityTitle: "Rynek", description: "", location: "" },
      ],
    ]);
  });

  test("un CSV con una riga sbagliata non si importa", async () => {
    const importate: unknown[] = [];
    monta(
      <CsvImportSheet
        open
        busy={false}
        onClose={() => {}}
        onImport={(rows) => importate.push(rows)}
      />,
    );

    const input = document.body.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(
      ["Giorno,Ora Inizio,Titolo Tappa,Descrizione,Location\n0,10:00,Wawel,,"],
      "rotta.csv",
      { type: "text/csv" },
    );
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    act(() => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });

    await attendi(() => (document.body.textContent ?? "").includes("Giorno non valido"));
    const conferma = bottoneConTesto(document.body, "Importa 0 tappe");
    expect(conferma.disabled).toBe(true);
    clicca(conferma);
    expect(importate).toEqual([]);
  });
});
