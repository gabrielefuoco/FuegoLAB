import { afterEach, describe, expect, test } from "bun:test";
import "../../../../web/src/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { PendingAction } from "@fuegolab/shared/hitl";
import { HitlCard } from "@/core/hitl/HitlCard";
import {
  filmHitlRenderers,
  type FilmChangeProfileTypeHitlPayload,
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
  status: PendingAction["status"] = "pending",
): PendingAction<FilmChangeProfileTypeHitlPayload> {
  return {
    id: "act-tipo-1",
    appId: "film",
    chatId: "chat-1",
    turnId: "turn-1",
    actionType: "film.cambia_tipo_profilo",
    status,
    createdAt: "2026-12-24T12:00:00.000Z",
    resolvedAt: null,
    result: null,
    payload: {
      profileId: "p_ani",
      name: "Anime",
      emoji: "🍥",
      tipoAttuale: "anime",
      tipoNuovo: "bambini",
    },
  };
}

describe("card HITL film.cambia_tipo_profilo (film-v3/09)", () => {
  test("è registrata nel manifest, mostra la transizione e avvisa che la home verrà svuotata e andrà ricompilata", () => {
    expect(Boolean(filmManifest.hitlRenderers?.["film.cambia_tipo_profilo"])).toBe(true);
    const renderer = filmHitlRenderers["film.cambia_tipo_profilo"]!;
    expect(renderer.getHeader(makeAction().payload).label).toBe("Cambia tipo profilo");

    const action = makeAction();
    let confirmed = false;
    let rejected = false;
    const container = monta(
      <HitlCard
        action={action}
        renderer={renderer}
        draft={action.payload}
        onDraftChange={() => {}}
        busy={false}
        onConfirm={() => {
          confirmed = true;
        }}
        onReject={() => {
          rejected = true;
        }}
      />,
    );

    expect(
      container.querySelector('[data-testid="hitl-film-cambia-tipo-profilo"]'),
    ).not.toBeNull();
    expect(container.textContent).toContain("Anime");
    expect(container.textContent).toContain("anime → bambini");
    expect(container.textContent).toContain(
      "la home di questo profilo verrà svuotata e andrà ricompilata con le regole del nuovo tipo",
    );
    expect(container.textContent).toContain("La cura salvata resta intatta");

    const confirmBtn = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Conferma"),
    ) as HTMLButtonElement;
    act(() => {
      confirmBtn.click();
    });
    expect(confirmed).toBe(true);

    const rejectBtn = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Scarta"),
    ) as HTMLButtonElement;
    act(() => {
      rejectBtn.click();
    });
    expect(rejected).toBe(true);
  });

  test("la ricevuta distingue confermata e annullata", () => {
    const ReceiptRow = filmHitlRenderers["film.cambia_tipo_profilo"]!.ReceiptRow;

    const confermata = monta(<ReceiptRow action={makeAction("confirmed")} />);
    expect(confermata.textContent).toContain('Tipo di "Anime" cambiato in bambini');

    act(() => radice?.unmount());
    radice = null;
    document.body.innerHTML = "";
    const annullata = monta(<ReceiptRow action={makeAction("rejected")} />);
    expect(annullata.textContent).toContain('Tipo invariato per "Anime"');
  });
});
