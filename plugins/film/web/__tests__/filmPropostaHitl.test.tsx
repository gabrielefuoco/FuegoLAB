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
import { filmManifest } from "../manifest";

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

function makeAction(
  overrides: Partial<PendingAction<FilmProposalHitlPayload>> = {},
): PendingAction<FilmProposalHitlPayload> {
  return {
    id: "act-prop-1",
    appId: "film",
    chatId: "chat-1",
    turnId: "turn-1",
    actionType: "film.proposta",
    status: "pending",
    createdAt: "2026-12-23T22:00:00.000Z",
    resolvedAt: null,
    result: null,
    payload: {
      title: 'Nuova riga "Natale"',
      tipo: "crea",
      nome: "Natale",
      motivo: "Hai guardato molti classici delle feste.",
      posizione: 2,
      totaleRighe: 5,
      origine: "agente",
      semi: [
        {
          tmdbId: 603,
          titolo: "Matrix",
          anno: "1999",
          poster: "https://img.test/603.jpg",
        },
        {
          tmdbId: 27205,
          titolo: "Inception",
          anno: "2010",
          poster: null,
        },
      ],
    },
    ...overrides,
  };
}

describe("HITL film.proposta (ticket 08)", () => {
  test("registrata nel manifest e rende anteprima poster, nome modificabile, chip e posizione", () => {
    expect(Boolean(filmManifest.hitlRenderers?.["film.proposta"])).toBe(true);
    const renderer = filmHitlRenderers["film.proposta"]!;
    const action = makeAction();
    expect(renderer.getHeader(action.payload).label).toBe('Nuova riga "Natale"');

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

    expect(container.textContent).toContain("Hai guardato molti classici delle feste.");
    expect(container.querySelector('img[alt="Matrix"]')?.getAttribute("src")).toBe(
      "https://img.test/603.jpg",
    );
    expect(container.querySelector('[data-testid="hitl-film-proposta-name-counter"]')?.textContent).toBe("6/32");
    expect(container.querySelector('[data-testid="hitl-film-proposta-chips"]')?.textContent).toContain("Matrix");
    expect(container.querySelector('[data-testid="hitl-film-proposta-chips"]')?.textContent).toContain("Inception");
    expect((container.querySelector("#hitl-proposal-position") as HTMLInputElement).value).toBe("2");
  });

  test("modifica nome, rimuove/aggiunge chip (tmdbId), cambia posizione e conferma invia la bozza modificata", () => {
    const renderer = filmHitlRenderers["film.proposta"]!;
    const initial = makeAction();
    let confirmedDraft: FilmProposalHitlPayload | null = null;
    let rejected = false;

    function StatefulCard() {
      const [draft, setDraft] = useState<FilmProposalHitlPayload>(initial.payload);
      return (
        <HitlCard
          action={initial}
          renderer={renderer}
          draft={draft}
          onDraftChange={(patch) =>
            setDraft((prev) => ({
              ...prev,
              ...(patch as Partial<FilmProposalHitlPayload>),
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

    // Modifica nome
    const nameInput = container.querySelector("#hitl-proposal-name") as HTMLInputElement;
    act(() => {
      setInputValue(nameInput, "Natale noir");
    });

    // Rimuove il chip Inception
    const removeInception = container.querySelector(
      '[aria-label="Rimuovi seme Inception"]',
    ) as HTMLButtonElement;
    act(() => {
      removeInception.click();
    });

    // Aggiunge tmdbId duplicato (603) -> errore leggibile
    const seedInput = container.querySelector("#hitl-proposal-seed-input") as HTMLInputElement;
    act(() => {
      setInputValue(seedInput, "603");
    });
    const addDupBtn = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Aggiungi"),
    ) as HTMLButtonElement;
    act(() => {
      addDupBtn.click();
    });
    expect(container.textContent).toContain("già nei semi");

    // Aggiunge tmdbId nuovo (155)
    act(() => {
      setInputValue(seedInput, "155");
    });
    const addBtn = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Aggiungi"),
    ) as HTMLButtonElement;
    act(() => {
      addBtn.click();
    });

    // Cambia posizione a 1
    const posInput = container.querySelector("#hitl-proposal-position") as HTMLInputElement;
    act(() => {
      setInputValue(posInput, "1");
    });

    // Conferma invia la bozza modificata
    const confirmBtn = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Conferma"),
    ) as HTMLButtonElement;
    act(() => {
      confirmBtn.click();
    });

    expect(rejected).toBe(false);
    expect(confirmedDraft).not.toBeNull();
    expect(confirmedDraft!.nome).toBe("Natale noir");
    expect(confirmedDraft!.posizione).toBe(1);
    expect(confirmedDraft!.semi.map((s) => s.tmdbId)).toEqual([603, 155]);
  });

  test("nome oltre 32 caratteri mostra errore e contatore rosso; ricerca titolo aggiunge chip risolto", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/film/ricerca")) {
        return new Response(
          JSON.stringify({
            results: [
              {
                tmdbId: 155,
                titolo: "Il cavaliere oscuro",
                anno: "2008",
                poster: "https://img.test/155.jpg",
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;

    const renderer = filmHitlRenderers["film.proposta"]!;
    const initial = makeAction();

    function StatefulCard() {
      const [draft, setDraft] = useState<FilmProposalHitlPayload>(initial.payload);
      return (
        <HitlCard
          action={initial}
          renderer={renderer}
          draft={draft}
          onDraftChange={(patch) =>
            setDraft((prev) => ({
              ...prev,
              ...(patch as Partial<FilmProposalHitlPayload>),
            }))
          }
          busy={false}
          onConfirm={() => {}}
          onReject={() => {}}
        />
      );
    }

    const container = monta(<StatefulCard />);

    const nameInput = container.querySelector("#hitl-proposal-name") as HTMLInputElement;
    act(() => {
      setInputValue(nameInput, "A".repeat(35));
    });
    expect(
      container.querySelector('[data-testid="hitl-film-proposta-name-counter"]')
        ?.textContent,
    ).toBe("35/32");
    expect(container.textContent).toContain("non può superare i 32 caratteri");

    // Ricerca per titolo
    const seedInput = container.querySelector("#hitl-proposal-seed-input") as HTMLInputElement;
    act(() => {
      setInputValue(seedInput, "cavaliere");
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
    expect(resultBtn.textContent).toContain("Il cavaliere oscuro");
    act(() => {
      resultBtn.click();
    });
    expect(
      container.querySelector('[data-testid="hitl-film-proposta-chips"]')
        ?.textContent,
    ).toContain("Il cavaliere oscuro");
  });

  test("riga motore mostra chip in sola lettura; annulla chiama onReject; ricevuta ok/partial/rejected", () => {
    const renderer = filmHitlRenderers["film.proposta"]!;
    let rejected = false;
    const motorAction = makeAction({
      payload: {
        title: 'Rinomina "Sci-fi" in "Spazio"',
        tipo: "rinomina",
        rowId: "cat_scifi",
        nomeAttuale: "Sci-fi",
        nome: "Spazio",
        origine: "motore",
        semi: [{ tmdbId: 603, titolo: "Matrix", anno: "1999", poster: null }],
      },
    });

    const container = monta(
      <HitlCard
        action={motorAction}
        renderer={renderer}
        draft={motorAction.payload}
        onDraftChange={() => {}}
        busy={false}
        onConfirm={() => {}}
        onReject={() => {
          rejected = true;
        }}
      />,
    );

    expect(container.textContent).toContain("Nome attuale: Sci-fi");
    expect(container.textContent).toContain(
      "Per le righe del motore i semi non si modificano dalla card.",
    );
    expect(container.querySelector("#hitl-proposal-seed-input")).toBeNull();

    const rejectBtn = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Scarta"),
    ) as HTMLButtonElement;
    act(() => {
      rejectBtn.click();
    });
    expect(rejected).toBe(true);

    // Ricevuta partial
    act(() => radice?.unmount());
    radice = null;
    const ReceiptRow = renderer.ReceiptRow;
    const partialResult: FilmProposalHitlResult = {
      status: "partial",
      tipo: "crea",
      rowId: "r_1",
      nome: "Natale",
      semi: [603],
      posizione: 1,
      curaVersione: 3,
      istantaneaId: null,
      compilazione: {
        esito: "errore",
        code: "motore_giu",
        message: "Motore offline.",
      },
      message: "Cura salvata, compilazione fallita: la home precedente resta online.",
    };
    const partialContainer = monta(
      <ReceiptRow
        action={makeAction({ status: "confirmed", result: partialResult })}
      />,
    );
    expect(partialContainer.textContent).toContain("Cura salvata, compilazione fallita");
    expect(partialContainer.textContent).toContain("motore_giu: Motore offline.");

    // Ricevuta annullata
    act(() => radice?.unmount());
    radice = null;
    const rejectedContainer = monta(
      <ReceiptRow action={makeAction({ status: "rejected", result: null })} />,
    );
    expect(rejectedContainer.textContent).toContain(
      "Proposta annullata: nessuna modifica applicata.",
    );
  });

  test("separa su riga motore: chip modificabili scegliendo tra semiRiga, nome <= 32, errori 0/tutti", () => {
    const renderer = filmHitlRenderers["film.proposta"]!;
    const initial = makeAction({
      payload: {
        title: 'Separa "Cyberpunk" da "Sci-fi"',
        tipo: "separa",
        rowId: "cat_scifi",
        nomeAttuale: "Sci-fi",
        nome: "Cyberpunk",
        origine: "motore",
        semi: [
          { tmdbId: 603, titolo: "Matrix", anno: "1999", poster: "https://img.test/603.jpg" },
        ],
        semiRiga: [
          { tmdbId: 603, titolo: "Matrix", anno: "1999", poster: "https://img.test/603.jpg" },
          { tmdbId: 27205, titolo: "Inception", anno: "2010", poster: null },
          { tmdbId: 155, titolo: "Il cavaliere oscuro", anno: "2008", poster: null },
        ],
      },
    });
    let confirmedDraft: FilmProposalHitlPayload | null = null;

    function StatefulCard() {
      const [draft, setDraft] = useState<FilmProposalHitlPayload>(initial.payload);
      return (
        <HitlCard
          action={initial}
          renderer={renderer}
          draft={draft}
          onDraftChange={(patch) =>
            setDraft((prev) => ({
              ...prev,
              ...(patch as Partial<FilmProposalHitlPayload>),
            }))
          }
          busy={false}
          onConfirm={() => {
            confirmedDraft = draft;
          }}
          onReject={() => {}}
        />
      );
    }

    expect(renderer.getHeader(initial.payload).label).toBe('Separa da "Sci-fi"');
    const container = monta(<StatefulCard />);

    // Niente campo ricerca libera: si sceglie solo tra i semi reali della riga.
    expect(container.querySelector("#hitl-proposal-seed-input")).toBeNull();
    expect(container.textContent).toContain("Da riga: Sci-fi");
    expect(
      container.querySelector('[data-testid="hitl-film-proposta-available-seeds"]')?.textContent,
    ).toContain("Inception");

    // Rimuove Matrix -> resta 0 -> errore minimo 1 seme
    act(() => {
      (
        container.querySelector('[aria-label="Rimuovi seme Matrix"]') as HTMLButtonElement
      ).click();
    });
    expect(container.textContent).toContain("Seleziona almeno 1 seme");

    // Riaggiunge tutti i 3 semi -> errore "lascia almeno 1 seme nella riga di origine"
    for (const label of ["Matrix", "Inception", "Il cavaliere oscuro"]) {
      const btn = [
        ...container.querySelectorAll('[data-testid="hitl-film-proposta-available-seeds"] button'),
      ].find((b) => b.textContent?.includes(label)) as HTMLButtonElement;
      act(() => {
        btn.click();
      });
    }
    expect(container.textContent).toContain("Lascia almeno 1 seme nella riga di origine");

    // Toglie Il cavaliere oscuro -> ne restano 2 -> conferma ok
    act(() => {
      (
        container.querySelector(
          '[aria-label="Rimuovi seme Il cavaliere oscuro"]',
        ) as HTMLButtonElement
      ).click();
    });
    expect(container.textContent).not.toContain("Lascia almeno 1 seme nella riga di origine");

    const nameInput = container.querySelector("#hitl-proposal-name") as HTMLInputElement;
    act(() => {
      setInputValue(nameInput, "Sci-fi mentale");
    });

    const confirmBtn = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Conferma"),
    ) as HTMLButtonElement;
    act(() => {
      confirmBtn.click();
    });

    expect(confirmedDraft).not.toBeNull();
    expect(confirmedDraft!.nome).toBe("Sci-fi mentale");
    expect(confirmedDraft!.semi.map((s) => s.tmdbId)).toEqual([603, 27205]);
  });
});

describe("HITL film.proposta — medium esplicito (ticket 05)", () => {
  test("chip, poster e risultati di ricerca mostrano «Serie · Titolo» quando c'è il medium", () => {
    const renderer = filmHitlRenderers["film.proposta"]!;
    const base = makeAction();
    const action = makeAction({
      payload: {
        ...base.payload,
        semi: [
          {
            tmdbId: 1420,
            medium: "series",
            titolo: "New Girl",
            anno: "2011",
            poster: "https://img.test/new-girl.jpg",
          },
          {
            tmdbId: 603,
            medium: "movie",
            titolo: "Matrix",
            anno: "1999",
            poster: null,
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
    const chips = container.querySelector('[data-testid="hitl-film-proposta-chips"]');
    expect(chips?.textContent).toContain("Serie · New Girl");
    expect(chips?.textContent).toContain("Film · Matrix");
    const posters = container.querySelector('[data-testid="hitl-film-proposta-posters"]');
    expect(posters?.textContent).toContain("Serie · New Girl");
  });

  test("payload vecchio senza medium: le chip restano col solo titolo", () => {
    const renderer = filmHitlRenderers["film.proposta"]!;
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
    const chips = container.querySelector('[data-testid="hitl-film-proposta-chips"]');
    expect(chips?.textContent).toContain("Matrix");
    expect(chips?.textContent).not.toContain("Film ·");
    expect(chips?.textContent).not.toContain("Serie ·");
  });
});

describe("HITL film.proposta — unisci (film-v3/08)", () => {
  test("mostra righe unite, poster e chip di entrambe le righe in sola lettura, nome modificabile e ricevuta", () => {
    const renderer = filmHitlRenderers["film.proposta"]!;
    const initial = makeAction({
      payload: {
        title: 'Unisci righe in "Preferiti sera"',
        tipo: "unisci",
        righe: ["cat_scifi", "r_classici"],
        nomiRighe: ["Sci-fi", "Classici"],
        nomeAttuale: "Sci-fi + Classici",
        nome: "Preferiti sera",
        motivo: "Le due righe condividono Matrix.",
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
            tmdbId: 1420,
            medium: "series",
            titolo: "New Girl",
            anno: "2011",
            poster: "https://img.test/1420.jpg",
          },
        ],
      },
    });
    let confirmedDraft: FilmProposalHitlPayload | null = null;
    let rejected = false;

    function StatefulCard() {
      const [draft, setDraft] = useState<FilmProposalHitlPayload>(initial.payload);
      return (
        <HitlCard
          action={initial}
          renderer={renderer}
          draft={draft}
          onDraftChange={(patch) =>
            setDraft((prev) => ({
              ...prev,
              ...(patch as Partial<FilmProposalHitlPayload>),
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

    expect(renderer.getHeader(initial.payload).label).toBe(
      'Unisci righe in "Preferiti sera"',
    );
    const container = monta(<StatefulCard />);

    expect(container.textContent).toContain("Righe unite: Sci-fi + Classici");
    expect(container.textContent).toContain("Le due righe condividono Matrix.");
    expect(container.querySelector('img[alt="Matrix"]')?.getAttribute("src")).toBe(
      "https://img.test/603.jpg",
    );
    expect(container.querySelector('img[alt="New Girl"]')?.getAttribute("src")).toBe(
      "https://img.test/1420.jpg",
    );
    expect(container.querySelector("#hitl-proposal-seed-input")).toBeNull();
    expect(container.textContent).toContain(
      "I semi uniti arrivano da entrambe le righe e non si modificano dalla card.",
    );
    expect(container.querySelector('[data-testid="hitl-film-proposta-chips"]')?.textContent).toContain(
      "Serie · New Girl",
    );

    const nameInput = container.querySelector("#hitl-proposal-name") as HTMLInputElement;
    act(() => {
      setInputValue(nameInput, "A".repeat(35));
    });
    expect(container.textContent).toContain("non può superare i 32 caratteri");

    act(() => {
      setInputValue(nameInput, "Serata cult");
    });
    const confirmBtn = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Conferma"),
    ) as HTMLButtonElement;
    act(() => {
      confirmBtn.click();
    });
    expect(rejected).toBe(false);
    expect(confirmedDraft).not.toBeNull();
    expect(confirmedDraft!.nome).toBe("Serata cult");
    expect(confirmedDraft!.righe).toEqual(["cat_scifi", "r_classici"]);

    const rejectBtn = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Scarta"),
    ) as HTMLButtonElement;
    act(() => {
      rejectBtn.click();
    });
    expect(rejected).toBe(true);
  });

  test("movie:1420 e tv:1420 convivono nella card e rimuoverne uno non toglie l'altro", () => {
    const renderer = filmHitlRenderers["film.proposta"]!;
    const action = makeAction({
      payload: {
        title: 'Nuova riga "Id condivisi"',
        tipo: "crea",
        nome: "Id condivisi",
        origine: "agente",
        semi: [
          {
            tmdbId: 1420,
            medium: "movie",
            titolo: "Breakfast on Pluto",
            anno: "2005",
            poster: null,
          },
          {
            tmdbId: 1420,
            medium: "series",
            titolo: "New Girl",
            anno: "2011",
            poster: null,
          },
        ],
      },
    });

    function StatefulCard() {
      const [draft, setDraft] = useState(action.payload);
      return (
        <HitlCard
          action={action}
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
    const chips = container.querySelector('[data-testid="hitl-film-proposta-chips"]')!;
    expect(chips.textContent).toContain("Film · Breakfast on Pluto");
    expect(chips.textContent).toContain("Serie · New Girl");

    const removeNewGirl = container.querySelector(
      'button[aria-label*="New Girl"]',
    ) as HTMLButtonElement;
    act(() => {
      removeNewGirl.click();
    });

    expect(chips.textContent).toContain("Film · Breakfast on Pluto");
    expect(chips.textContent).not.toContain("Serie · New Girl");

    // Anche il risultato tipizzato accetta chiavi canoniche `movie:<id>` / `tv:<id>`.
    const result: FilmProposalHitlResult = {
      status: "ok",
      tipo: "unisci",
      rowId: "r_1",
      nome: "Unita",
      semi: ["movie:1420", "tv:1420"],
      posizione: null,
      curaVersione: 2,
      istantaneaId: "ist_1",
      compilazione: { esito: "ok", id: "ist_1" },
      message: "Fatto",
    };
    expect(result.semi).toEqual(["movie:1420", "tv:1420"]);
  });

  test("separa con movie:1420 selezionato mostra comunque tv:1420 tra i semi disponibili", () => {
    const renderer = filmHitlRenderers["film.proposta"]!;
    const movieSeed = {
      tmdbId: 1420,
      medium: "movie" as const,
      titolo: "Breakfast on Pluto",
      anno: "2005",
      poster: null,
    };
    const tvSeed = {
      tmdbId: 1420,
      medium: "series" as const,
      titolo: "New Girl",
      anno: "2011",
      poster: null,
    };
    const action = makeAction({
      payload: {
        title: "Separa riga",
        tipo: "separa",
        rowId: "r_mix",
        nomeAttuale: "Misto",
        nome: "Solo film",
        origine: "agente",
        semi: [movieSeed],
        semiRiga: [movieSeed, tvSeed],
      },
    });

    function StatefulCard() {
      const [draft, setDraft] = useState(action.payload);
      return (
        <HitlCard
          action={action}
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
    const available = container.querySelector(
      '[data-testid="hitl-film-proposta-available-seeds"]',
    )!;
    expect(available.textContent).toContain("Serie · New Girl");

    const addTv = [...available.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("New Girl"),
    ) as HTMLButtonElement;
    act(() => {
      addTv.click();
    });

    const chips = container.querySelector('[data-testid="hitl-film-proposta-chips"]')!;
    expect(chips.textContent).toContain("Film · Breakfast on Pluto");
    expect(chips.textContent).toContain("Serie · New Girl");
  });
});
