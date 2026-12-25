import { afterEach, describe, expect, test } from "bun:test";
import "../../../../web/src/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { PendingAction } from "@fuegolab/shared/hitl";
import { HitlCard } from "@/core/hitl/HitlCard";
import {
  filmHitlRenderers,
  type FilmRemoveStremioItemHitlPayload,
  type FilmRepairStremioLibraryHitlPayload,
  type FilmRestoreStremioLibraryHitlPayload,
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

function makeAction<T>(
  actionType: string,
  payload: T,
  status: PendingAction["status"] = "pending",
): PendingAction<T> {
  return {
    id: `act-${actionType}`,
    appId: "film",
    chatId: "chat-1",
    turnId: "turn-1",
    actionType,
    status,
    createdAt: "2026-12-25T10:00:00.000Z",
    resolvedAt: null,
    result: null,
    payload,
  };
}

describe("card HITL libreria Stremio (ticket 03)", () => {
  test("film.rimuovi_item_stremio mostra anteprima sanificata e ricevute", () => {
    expect(Boolean(filmManifest.hitlRenderers?.["film.rimuovi_item_stremio"])).toBe(true);
    const renderer = filmHitlRenderers["film.rimuovi_item_stremio"]!;
    const payload: FilmRemoveStremioItemHitlPayload = {
      chiave: "tv:12477",
      name: "Fourth Reading",
      type: "series",
      motivo: "Match sbagliato",
    };
    const action = makeAction("film.rimuovi_item_stremio", payload);
    const container = monta(
      <HitlCard
        action={action}
        renderer={renderer}
        draft={payload}
        onDraftChange={() => {}}
        busy={false}
        onConfirm={() => {}}
        onReject={() => {}}
      />,
    );
    expect(
      container.querySelector('[data-testid="hitl-film-rimuovi-item-stremio"]'),
    ).not.toBeNull();
    expect(container.textContent).toContain("Fourth Reading");
    expect(container.textContent).toContain("tv:12477");
    expect(container.textContent).toContain("Match sbagliato");
    expect(container.textContent).not.toContain("authKey");
    expect(container.textContent).not.toContain("transportUrl");

    document.body.innerHTML = "";
    const Receipt = renderer.ReceiptRow;
    expect(
      monta(<Receipt action={makeAction("film.rimuovi_item_stremio", payload, "confirmed")} />)
        .textContent,
    ).toContain("Item rimosso da Stremio: Fourth Reading");
    document.body.innerHTML = "";
    expect(
      monta(<Receipt action={makeAction("film.rimuovi_item_stremio", payload, "rejected")} />)
        .textContent,
    ).toContain("Item mantenuto su Stremio: Fourth Reading");
  });

  test("film.ripara_libreria_stremio mostra conteggi e modifiche sanificate", () => {
    expect(Boolean(filmManifest.hitlRenderers?.["film.ripara_libreria_stremio"])).toBe(true);
    const renderer = filmHitlRenderers["film.ripara_libreria_stremio"]!;
    const payload: FilmRepairStremioLibraryHitlPayload = {
      riparabili: 2,
      nonRiparabili: 1,
      modifiche: [
        { id: "tmdb:100", campi: ["_ctime", "_mtime"] },
        { id: "tmdb:200", campi: ["state.timeOffset"] },
      ],
      motivo: "Date mancanti",
    };
    const action = makeAction("film.ripara_libreria_stremio", payload);
    const container = monta(
      <HitlCard
        action={action}
        renderer={renderer}
        draft={payload}
        onDraftChange={() => {}}
        busy={false}
        onConfirm={() => {}}
        onReject={() => {}}
      />,
    );
    expect(
      container.querySelector('[data-testid="hitl-film-ripara-libreria-stremio"]'),
    ).not.toBeNull();
    expect(container.textContent).toContain("2 item riparabili");
    expect(container.textContent).toContain("1 non riparabili");
    expect(container.textContent).toContain("tmdb:100");
    expect(container.textContent).toContain("_ctime, _mtime");

    document.body.innerHTML = "";
    const Receipt = renderer.ReceiptRow;
    expect(
      monta(<Receipt action={makeAction("film.ripara_libreria_stremio", payload, "confirmed")} />)
        .textContent,
    ).toContain("Libreria Stremio riparata (2 item)");
    document.body.innerHTML = "";
    expect(
      monta(<Receipt action={makeAction("film.ripara_libreria_stremio", payload, "rejected")} />)
        .textContent,
    ).toContain("Riparazione annullata: nessuna modifica");
  });

  test("film.ripristina_libreria_stremio mostra snapshotId e ricevute", () => {
    expect(Boolean(filmManifest.hitlRenderers?.["film.ripristina_libreria_stremio"])).toBe(true);
    const renderer = filmHitlRenderers["film.ripristina_libreria_stremio"]!;
    const payload: FilmRestoreStremioLibraryHitlPayload = {
      snapshotId: "snap-1",
      causa: "backup-manuale",
      totaleItems: 120,
      motivo: "Torna allo stato pulito",
    };
    const action = makeAction("film.ripristina_libreria_stremio", payload);
    const container = monta(
      <HitlCard
        action={action}
        renderer={renderer}
        draft={payload}
        onDraftChange={() => {}}
        busy={false}
        onConfirm={() => {}}
        onReject={() => {}}
      />,
    );
    expect(
      container.querySelector('[data-testid="hitl-film-ripristina-libreria-stremio"]'),
    ).not.toBeNull();
    expect(container.textContent).toContain("snap-1");
    expect(container.textContent).toContain("120 item");
    expect(container.textContent).toContain("backup-manuale");

    document.body.innerHTML = "";
    const Receipt = renderer.ReceiptRow;
    expect(
      monta(<Receipt action={makeAction("film.ripristina_libreria_stremio", payload, "confirmed")} />)
        .textContent,
    ).toContain("Libreria Stremio ripristinata: snap-1");
    document.body.innerHTML = "";
    expect(
      monta(<Receipt action={makeAction("film.ripristina_libreria_stremio", payload, "rejected")} />)
        .textContent,
    ).toContain("Ripristino annullato: snap-1");
  });
});
