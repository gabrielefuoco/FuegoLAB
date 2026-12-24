import { afterEach, describe, expect, test } from "bun:test";
import "../../../../web/src/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { PendingAction } from "@fuegolab/shared/hitl";
import { HitlCard } from "@/core/hitl/HitlCard";
import {
  filmHitlRenderers,
  type FilmEmptyCureHitlPayload,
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
): PendingAction<FilmEmptyCureHitlPayload> {
  return {
    id: "act-svuota-1",
    appId: "film",
    chatId: "chat-1",
    turnId: "turn-1",
    actionType: "film.svuota_cura",
    status,
    createdAt: "2026-12-24T10:00:00.000Z",
    resolvedAt: null,
    result: null,
    payload: { title: "Svuota la cura", profileId: "p_gen" },
  };
}

describe("card HITL film.svuota_cura (film-v2/04)", () => {
  test("è registrata nel manifest e mostra l'avviso di svuotamento", () => {
    expect(Boolean(filmManifest.hitlRenderers?.["film.svuota_cura"])).toBe(true);
    const renderer = filmHitlRenderers["film.svuota_cura"]!;
    expect(renderer.getHeader(makeAction().payload).label).toBe("Svuota la cura");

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
    expect(container.querySelector('[data-testid="hitl-film-svuota-cura"]')).not.toBeNull();
    expect(container.textContent).toContain(
      "tutte le righe personalizzate vengono rimosse",
    );
  });

  test("la ricevuta distingue confermata e annullata", () => {
    const ReceiptRow = filmHitlRenderers["film.svuota_cura"]!.ReceiptRow;

    const confermata = monta(<ReceiptRow action={makeAction("confirmed")} />);
    expect(confermata.textContent).toContain("Cura svuotata e home ricompilata");

    document.body.innerHTML = "";
    const annullata = monta(<ReceiptRow action={makeAction("rejected")} />);
    expect(annullata.textContent).toContain("Cura invariata: nessuna modifica");
  });
});
