import { afterEach, describe, expect, test } from "bun:test";
import "../../../../web/src/core/ui/__tests__/dom";
import { act, useState } from "react";
import type { Root } from "react-dom/client";
import type { PendingAction } from "@fuegolab/shared/hitl";
import { HitlCard } from "@/core/hitl/HitlCard";
import {
  filmHitlRenderers,
  type FilmProposalHitlPayload,
  type FilmProposalHitlResult,
} from "../hitl/filmHitlRenderers";

const { createRoot } = await import("react-dom/client");

const realFetch = globalThis.fetch;
let radice: Root | null = null;

function monta(nodo: React.ReactNode) {
  const contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  radice = createRoot(contenitore);
  act(() => {
    radice!.render(nodo);
  });
  return contenitore;
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
  globalThis.fetch = realFetch;
});

function makeSemiAction(
  overrides: Partial<FilmProposalHitlPayload> = {},
): PendingAction<FilmProposalHitlPayload> {
  return {
    id: "act-semi-1",
    appId: "film",
    chatId: "chat-1",
    turnId: "turn-1",
    actionType: "film.proposta",
    status: "pending",
    createdAt: "2026-12-25T15:00:00.000Z",
    resolvedAt: null,
    result: null,
    payload: {
      title: 'Semi di "Film · Fantascienza"',
      tipo: "semi",
      rowId: "cat_scifi",
      nomeAttuale: "Film · Fantascienza",
      nome: "Film · Fantascienza",
      motivo: "Oppenheimer non appartiene a Fantascienza.",
      origine: "motore",
      semi: [
        {
          tmdbId: 603,
          medium: "movie",
          titolo: "Matrix",
          anno: "1999",
          poster: "https://img.test/603.jpg",
        },
        {
          tmdbId: 872585,
          medium: "movie",
          titolo: "Oppenheimer",
          anno: "2023",
          poster: "https://img.test/872585.jpg",
        },
      ],
      aggiungi: [],
      togli: [
        {
          tmdbId: 872585,
          medium: "movie",
          titolo: "Oppenheimer",
          anno: "2023",
          poster: "https://img.test/872585.jpg",
        },
      ],
      ...overrides,
    },
  };
}

describe("HITL film.proposta — tipo semi (film-v5/03)", () => {
  test("mostra chip attuali, da aggiungere, da togliere, ricerca e gestisce restore/rimozione", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/film/ricerca")) {
        return new Response(
          JSON.stringify({
            results: [
              {
                tmdbId: 157336,
                medium: "movie",
                titolo: "Interstellar",
                anno: "2014",
                poster: "https://img.test/157336.jpg",
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;

    const renderer = filmHitlRenderers["film.proposta"]!;
    const initial = makeSemiAction();
    let confirmedDraft: FilmProposalHitlPayload | null = null;

    function StatefulCard() {
      const [draft, setDraft] = useState(initial.payload);
      return (
        <HitlCard
          action={initial}
          renderer={renderer}
          draft={draft}
          onDraftChange={(patch) => setDraft((prev) => ({ ...prev, ...patch }))}
          busy={false}
          onConfirm={() => {
            confirmedDraft = draft;
          }}
          onReject={() => {}}
        />
      );
    }

    expect(renderer.getHeader(initial.payload).label).toBe(
      'Semi di "Film · Fantascienza"',
    );
    const container = monta(<StatefulCard />);

    expect(container.textContent).toContain("Oppenheimer non appartiene a Fantascienza.");
    expect(container.textContent).toContain("Riga del motore:");
    expect(
      container.querySelector('[data-testid="hitl-film-proposta-seeds-counter"]')
        ?.textContent,
    ).toBe("Risultato: 1/20");
    expect(
      container.querySelector('[data-testid="hitl-film-proposta-remove-chips"]')
        ?.textContent,
    ).toContain("Film · Oppenheimer");

    // Numero nudo su riga motore rifiutato inline
    const seedInput = container.querySelector("#hitl-proposal-seed-input") as HTMLInputElement;
    act(() => {
      setInputValue(seedInput, "155");
    });
    const addBtn = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Aggiungi"),
    ) as HTMLButtonElement;
    act(() => {
      addBtn.click();
    });
    expect(container.textContent).toContain("niente id numerico nudo");

    // Ricerca titolo e aggiunta di Interstellar
    act(() => {
      setInputValue(seedInput, "interstellar");
    });
    const searchBtn = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Cerca"),
    ) as HTMLButtonElement;
    await act(async () => {
      searchBtn.click();
      await Promise.resolve();
    });
    const resultBtn = container.querySelector(
      '[data-testid="hitl-film-proposta-search-results"] button',
    ) as HTMLButtonElement;
    act(() => {
      resultBtn.click();
    });
    expect(
      container.querySelector('[data-testid="hitl-film-proposta-add-chips"]')
        ?.textContent,
    ).toContain("Film · Interstellar");
    expect(
      container.querySelector('[data-testid="hitl-film-proposta-seeds-counter"]')
        ?.textContent,
    ).toBe("Risultato: 2/20");

    // Conferma invia delta aggiornato
    const confirmBtn = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Conferma"),
    ) as HTMLButtonElement;
    act(() => {
      confirmBtn.click();
    });
    expect(confirmedDraft).not.toBeNull();
    expect(confirmedDraft!.aggiungi?.map((s) => `${s.medium}:${s.tmdbId}`)).toEqual([
      "movie:157336",
    ]);
    expect(confirmedDraft!.togli?.map((s) => `${s.medium}:${s.tmdbId}`)).toEqual([
      "movie:872585",
    ]);
  });

  test("rispetta limiti 1..20, ripristino seme da togliere, chiave tipizzata e ricevuta", () => {
    const renderer = filmHitlRenderers["film.proposta"]!;
    const twentySeeds = Array.from({ length: 20 }, (_, i) => ({
      tmdbId: 1000 + i,
      medium: "movie" as const,
      titolo: `Film ${i + 1}`,
      anno: "2020",
      poster: null,
    }));
    const initial = makeSemiAction({
      origine: "agente",
      semi: twentySeeds,
      aggiungi: [],
      togli: [],
    });

    function StatefulCard() {
      const [draft, setDraft] = useState(initial.payload);
      return (
        <HitlCard
          action={initial}
          renderer={renderer}
          draft={draft}
          onDraftChange={(patch) => setDraft((prev) => ({ ...prev, ...patch }))}
          busy={false}
          onConfirm={() => {}}
          onReject={() => {}}
        />
      );
    }

    const container = monta(<StatefulCard />);
    expect(container.textContent).toContain(
      "Seleziona almeno un seme da aggiungere o da togliere.",
    );

    // Con 20 semi, aggiungere un 21° via chiave tipizzata mostra l'errore limite
    const seedInput = container.querySelector("#hitl-proposal-seed-input") as HTMLInputElement;
    act(() => {
      setInputValue(seedInput, "tv:1420");
    });
    const addBtn = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Aggiungi"),
    ) as HTMLButtonElement;
    act(() => {
      addBtn.click();
    });
    expect(container.textContent).toContain("al massimo 20 semi");

    // Rimuove Film 1 -> diventa 19/20, poi ripristina Film 1 -> torna 20/20
    const removeFirst = container.querySelector(
      '[aria-label="Togli seme Film 1 dalla riga"]',
    ) as HTMLButtonElement;
    act(() => {
      removeFirst.click();
    });
    expect(
      container.querySelector('[data-testid="hitl-film-proposta-seeds-counter"]')
        ?.textContent,
    ).toBe("Risultato: 19/20");

    const undoRemove = container.querySelector(
      '[aria-label="Annulla rimozione di Film 1"]',
    ) as HTMLButtonElement;
    act(() => {
      undoRemove.click();
    });
    expect(
      container.querySelector('[data-testid="hitl-film-proposta-seeds-counter"]')
        ?.textContent,
    ).toBe("Risultato: 20/20");

    // Ricevuta finale
    act(() => radice?.unmount());
    radice = null;
    const ReceiptRow = renderer.ReceiptRow;
    const result: FilmProposalHitlResult = {
      status: "ok",
      esito: "ok",
      tipo: "semi",
      rowId: "cat_scifi",
      nome: "Film · Fantascienza",
      semi: ["movie:603", "movie:157336"],
      aggiungi: ["movie:157336"],
      togli: ["movie:872585"],
      posizione: null,
      curaVersione: 8,
      istantaneaId: "ist_semi_1",
      righeCambiate: [{ rowId: "cat_scifi", azione: "aggiornata" }],
      compilazione: { esito: "ok", id: "ist_semi_1" },
      message: 'Semi di "Film · Fantascienza" aggiornati e home compilata.',
    };
    const receiptContainer = monta(
      <ReceiptRow action={{ ...makeSemiAction(), status: "confirmed", result }} />,
    );
    expect(receiptContainer.textContent).toContain(
      'Semi di "Film · Fantascienza" aggiornati e home compilata.',
    );
  });
});
