import { afterEach, describe, expect, test } from "bun:test";
import "../../../../web/src/core/ui/__tests__/dom";
import { act, useState } from "react";
import type { Root } from "react-dom/client";
import type { PendingAction } from "@fuegolab/shared/hitl";
import { HitlCard } from "@/core/hitl/HitlCard";
import {
  filmHitlRenderers,
  type FilmVotesHitlPayload,
  type FilmVotesHitlResult,
} from "../hitl/filmHitlRenderers";
import { filmManifest } from "../manifest";

const { createRoot } = await import("react-dom/client");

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

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
});

function makeAction(
  overrides: Partial<PendingAction<FilmVotesHitlPayload>> = {},
): PendingAction<FilmVotesHitlPayload> {
  return {
    id: "act-voti-1",
    appId: "film",
    chatId: "chat-1",
    turnId: "turn-1",
    actionType: "film.voti",
    status: "pending",
    createdAt: "2026-12-23T20:00:00.000Z",
    resolvedAt: null,
    result: null,
    payload: {
      title: "Vota 5 titoli visti",
      items: [
        {
          tmdbId: 1,
          titolo: "Matrix",
          anno: "1999",
          poster: "https://img.test/matrix.jpg",
          choice: "salta",
        },
        {
          tmdbId: 2,
          titolo: "Arrival",
          anno: "2016",
          poster: null,
          choice: "salta",
        },
        {
          tmdbId: 3,
          titolo: "Parasite",
          anno: "2019",
          poster: "https://img.test/parasite.jpg",
          choice: "salta",
        },
        {
          tmdbId: 4,
          titolo: "Dune",
          anno: "2021",
          poster: null,
          choice: "salta",
        },
        {
          tmdbId: 5,
          titolo: "Past Lives",
          anno: "2023",
          poster: "https://img.test/past-lives.jpg",
          choice: "salta",
        },
      ],
    },
    ...overrides,
  };
}

describe("HITL film.voti (ticket 07)", () => {
  test("registrata nel manifest e rende fino a 5 titoli con poster/anno e default Salta", () => {
    expect(Boolean(filmManifest.hitlRenderers?.["film.voti"])).toBe(true);
    const renderer = filmHitlRenderers["film.voti"]!;
    expect(renderer.getHeader(makeAction().payload).label).toBe(
      "Voti sui titoli visti",
    );

    const action = makeAction();
    const container = monta(
      <HitlCard
        action={action}
        renderer={renderer}
        draft={action.payload}
        onDraftChange={() => {}}
        busy={false}
        onConfirm={() => {}}
        onReject={() => {}}
      />,
    );

    const rows = container.querySelectorAll('[data-testid^="hitl-film-voti-item-"]');
    expect(rows).toHaveLength(5);
    expect(container.textContent).toContain("Matrix");
    expect(container.textContent).toContain("1999");
    expect(container.textContent).toContain("Arrival");
    expect(container.textContent).toContain("2016");
    expect(container.querySelector('img[alt="Matrix"]')?.getAttribute("src")).toBe(
      "https://img.test/matrix.jpg",
    );
    expect(container.querySelector('img[alt="Arrival"]')).toBeNull();

    // Default Salta per ciascun titolo.
    const checkedRadios = [
      ...container.querySelectorAll('[role="radio"][aria-checked="true"]'),
    ];
    expect(checkedRadios).toHaveLength(5);
    expect(checkedRadios.every((el) => el.textContent === "Salta")).toBe(true);
  });

  test("cambio scelta via click e tastiera aggiorna la bozza inviata alla conferma", () => {
    const renderer = filmHitlRenderers["film.voti"]!;
    const initial = makeAction();
    let confirmedDraft: FilmVotesHitlPayload | null = null;
    let rejected = false;

    function StatefulCard() {
      const [draft, setDraft] = useState<FilmVotesHitlPayload>(initial.payload);
      return (
        <HitlCard
          action={initial}
          renderer={renderer}
          draft={draft}
          onDraftChange={(patch) =>
            setDraft((prev) => ({
              ...prev,
              ...(patch as Partial<FilmVotesHitlPayload>),
            }))
          }
          busy={false}
          onConfirm={() => {
            confirmedDraft = draft;
          }}
          onReject={() => {
            rejected = true;
          }}
        />
      );
    }

    const container = monta(<StatefulCard />);

    // Click su "Amato" per il primo titolo (Matrix).
    const matrixGroup = container.querySelector('[aria-label="Voto per Matrix"]')!;
    const amatoBtn = [...matrixGroup.querySelectorAll('[role="radio"]')].find(
      (b) => b.textContent === "Amato",
    ) as HTMLButtonElement;
    act(() => {
      amatoBtn.click();
    });
    expect(amatoBtn.getAttribute("aria-checked")).toBe("true");

    // Tastiera su Arrival: da "Salta" (ultimo) con ArrowRight torna a "Amato" (primo), poi ArrowRight → "Piaciuto".
    const arrivalGroup = container.querySelector('[aria-label="Voto per Arrival"]')!;
    const arrivalSkip = [...arrivalGroup.querySelectorAll('[role="radio"]')].find(
      (b) => b.textContent === "Salta",
    ) as HTMLButtonElement;
    act(() => {
      arrivalSkip.focus();
      arrivalSkip.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
      );
    });
    const arrivalLoved = [...arrivalGroup.querySelectorAll('[role="radio"]')].find(
      (b) => b.textContent === "Amato",
    ) as HTMLButtonElement;
    expect(arrivalLoved.getAttribute("aria-checked")).toBe("true");

    act(() => {
      arrivalLoved.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
      );
    });
    const arrivalLiked = [...arrivalGroup.querySelectorAll('[role="radio"]')].find(
      (b) => b.textContent === "Piaciuto",
    ) as HTMLButtonElement;
    expect(arrivalLiked.getAttribute("aria-checked")).toBe("true");

    // Conferma invia la bozza aggiornata.
    const confirmBtn = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Conferma"),
    ) as HTMLButtonElement;
    act(() => {
      confirmBtn.click();
    });

    expect(rejected).toBe(false);
    expect(confirmedDraft).not.toBeNull();
    expect(confirmedDraft!.items.map((i) => ({ id: i.tmdbId, choice: i.choice }))).toEqual([
      { id: 1, choice: "loved" },
      { id: 2, choice: "liked" },
      { id: 3, choice: "salta" },
      { id: 4, choice: "salta" },
      { id: 5, choice: "salta" },
    ]);
  });

  test("ricevuta mostra esiti per titolo in conferma e messaggio pulito in annullamento", () => {
    const ReceiptRow = filmHitlRenderers["film.voti"]!.ReceiptRow;
    const result: FilmVotesHitlResult = {
      writtenCount: 1,
      skippedCount: 1,
      errorCount: 1,
      segnaliDopoAumentato: true,
      message: "1 segnale registrato, 1 saltato, 1 non riuscito.",
      outcomes: [
        {
          tmdbId: 1,
          titolo: "Matrix",
          choice: "loved",
          status: "scritto",
          message: "Registrato",
        },
        {
          tmdbId: 2,
          titolo: "Arrival",
          choice: "salta",
          status: "saltato",
          message: "Saltato",
        },
        {
          tmdbId: 3,
          titolo: "Parasite",
          choice: "negative",
          status: "errore",
          message: "Titolo non più disponibile su YACA.",
        },
      ],
    };

    const confirmedContainer = monta(
      <ReceiptRow
        action={makeAction({
          status: "confirmed",
          result,
        })}
      />,
    );
    expect(confirmedContainer.textContent).toContain("1 segnale registrato");
    expect(confirmedContainer.textContent).toContain("Scritto: Amato");
    expect(confirmedContainer.textContent).toContain("Saltato");
    expect(confirmedContainer.textContent).toContain("Titolo non più disponibile su YACA.");

    act(() => radice?.unmount());
    radice = null;

    const rejectedContainer = monta(
      <ReceiptRow action={makeAction({ status: "rejected", result: null })} />,
    );
    expect(rejectedContainer.textContent).toContain(
      "Voti annullati: nessun segnale scritto",
    );
  });

  test("ricevuta mostra stato di compilazione ok, errore o saltata", () => {
    const ReceiptRow = filmHitlRenderers["film.voti"]!.ReceiptRow;

    const okContainer = monta(
      <ReceiptRow
        action={makeAction({
          status: "confirmed",
          result: {
            status: "ok",
            writtenCount: 2,
            skippedCount: 0,
            errorCount: 0,
            segnaliScritti: 2,
            segnaliDopo: 2,
            segnaliDopoAumentato: true,
            compilazione: {
              esito: "ok",
              istantaneaId: "snap-1",
              durataMs: 320,
              tentativi: 1,
            },
            message: "2 segnali registrati. Home ricompilata.",
            outcomes: [],
          } satisfies FilmVotesHitlResult,
        })}
      />,
    );
    expect(okContainer.textContent).toContain("Home ricompilata");
    expect(okContainer.textContent).toContain("Nuovi segnali prima della compilazione: 2");
    expect(
      okContainer.querySelector('[data-testid="hitl-film-voti-compile-status"]'),
    ).not.toBeNull();

    act(() => radice?.unmount());
    radice = null;

    const errContainer = monta(
      <ReceiptRow
        action={makeAction({
          status: "confirmed",
          result: {
            status: "partial",
            writtenCount: 1,
            skippedCount: 0,
            errorCount: 0,
            segnaliScritti: 1,
            segnaliDopoAumentato: true,
            compilazione: {
              esito: "errore",
              tentativi: 3,
              errore: "Motore non disponibile.",
            },
            message:
              "1 segnale registrato. Voti salvati, ma compilazione fallita: Motore non disponibile.",
            outcomes: [],
          } satisfies FilmVotesHitlResult,
        })}
      />,
    );
    expect(errContainer.textContent).toContain("Compilazione non riuscita");
    expect(errContainer.textContent).toContain("Motore non disponibile.");

    act(() => radice?.unmount());
    radice = null;

    const skippedContainer = monta(
      <ReceiptRow
        action={makeAction({
          status: "confirmed",
          result: {
            status: "ok",
            writtenCount: 0,
            skippedCount: 2,
            errorCount: 0,
            segnaliScritti: 0,
            segnaliDopoAumentato: false,
            compilazione: { esito: "saltata" },
            message: "2 saltati.",
            outcomes: [],
          } satisfies FilmVotesHitlResult,
        })}
      />,
    );
    expect(skippedContainer.textContent).toContain("2 saltati.");
    expect(
      skippedContainer.querySelector('[data-testid="hitl-film-voti-compile-status"]'),
    ).toBeNull();
  });
});

describe("HITL film.voti — medium esplicito (ticket 05)", () => {
  test("mostra «Serie · Titolo» / «Film · Titolo» quando il payload porta il medium", () => {
    const renderer = filmHitlRenderers["film.voti"]!;
    const base = makeAction();
    const action = makeAction({
      payload: {
        ...base.payload,
        items: [
          {
            tmdbId: 1420,
            medium: "series",
            titolo: "New Girl",
            anno: "2011",
            poster: null,
            choice: "salta",
          },
          {
            tmdbId: 603,
            medium: "movie",
            titolo: "Matrix",
            anno: "1999",
            poster: null,
            choice: "salta",
          },
        ],
      },
    });
    const container = monta(
      <HitlCard
        action={action}
        renderer={renderer}
        draft={action.payload}
        onDraftChange={() => {}}
        busy={false}
        onConfirm={() => {}}
        onReject={() => {}}
      />,
    );
    expect(
      container.querySelector('[data-testid="hitl-film-voti-titolo-1420"]')?.textContent,
    ).toBe("Serie · New Girl");
    expect(
      container.querySelector('[data-testid="hitl-film-voti-titolo-603"]')?.textContent,
    ).toBe("Film · Matrix");
  });

  test("payload vecchio senza medium: mostra il solo titolo, senza etichetta inventata", () => {
    const renderer = filmHitlRenderers["film.voti"]!;
    const action = makeAction();
    const container = monta(
      <HitlCard
        action={action}
        renderer={renderer}
        draft={action.payload}
        onDraftChange={() => {}}
        busy={false}
        onConfirm={() => {}}
        onReject={() => {}}
      />,
    );
    expect(
      container.querySelector('[data-testid="hitl-film-voti-titolo-1"]')?.textContent,
    ).toBe("Matrix");
    expect(container.textContent).not.toContain("Film ·");
    expect(container.textContent).not.toContain("Serie ·");
  });
});
