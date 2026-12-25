import { afterEach, describe, expect, test } from "bun:test";
import "../../../../web/src/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { PendingAction } from "@fuegolab/shared/hitl";
import { HitlCard } from "@/core/hitl/HitlCard";
import {
  filmHitlRenderers,
  type FilmStremioAddonHitlPayload,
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
  payload: FilmStremioAddonHitlPayload,
  status: PendingAction["status"] = "pending",
  result: unknown = null,
): PendingAction<FilmStremioAddonHitlPayload> {
  return {
    id: "act-addon-1",
    appId: "film",
    chatId: "chat-1",
    turnId: "turn-1",
    actionType: "film.addon_stremio",
    status,
    createdAt: "2026-12-25T15:00:00.000Z",
    resolvedAt: null,
    result,
    payload,
  };
}

describe("card HITL film.addon_stremio (v6/02)", () => {
  test("è registrata nel manifest e mostra anteprima prima→dopo per rimozione con shrink guard", () => {
    expect(Boolean(filmManifest.hitlRenderers?.["film.addon_stremio"])).toBe(true);
    const renderer = filmHitlRenderers["film.addon_stremio"]!;
    const action = makeAction({
      title: 'Rimuovi addon "Streams Pro"',
      azione: "rimuovi",
      addonId: "com.example.streams",
      nome: "Streams Pro",
      host: "addon.example.com",
      haConfig: true,
      totaleAddon: 2,
      totaleDopo: 1,
      shrinkGuardRichiesto: true,
    });
    expect(renderer.getHeader(action.payload)).toEqual({
      label: "Rimuovi addon",
      tone: "danger",
    });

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

    const body = container.querySelector('[data-testid="hitl-film-addon-stremio"]')!;
    expect(body).not.toBeNull();
    expect(body.textContent).toContain("Streams Pro");
    expect(body.textContent).toContain("com.example.streams");
    expect(body.textContent).toContain("addon.example.com");
    expect(body.textContent).toContain("Configurato");
    expect(body.textContent).toContain("Totale addon: 2 → 1");
    expect(
      container.querySelector('[data-testid="hitl-film-addon-shrink-warning"]'),
    ).not.toBeNull();

    // Nessuna card annidata (D5): niente elementi con bordo rounded-card dentro il body.
    expect(body.querySelectorAll(".rounded-card")).toHaveLength(0);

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

  test("mostra transizioni di riordino, aggiornamento versione e maschera eventuali URL accidentali", () => {
    const renderer = filmHitlRenderers["film.addon_stremio"]!;
    const reorderAction = makeAction({
      title: 'Riordina addon "Cinemeta"',
      azione: "riordina",
      addonId: "com.linvo.cinemeta",
      nome: "Cinemeta",
      host: "https://addon.example.com/SECRET_TOKEN/manifest.json",
      ordinePrima: 0,
      ordineNuovo: 2,
      motivo: "Vedi https://secret.example.com/token123",
    });
    const container = monta(
      <HitlCard
        action={reorderAction}
        renderer={renderer}
        draft={reorderAction.payload}
        onDraftChange={() => {}}
        busy={false}
        onConfirm={() => {}}
        onReject={() => {}}
      />,
    );

    expect(container.textContent).toContain("Posizione: 1 → 3");
    expect(container.textContent).toContain("addon.example.com");
    expect(container.textContent).not.toContain("SECRET_TOKEN");
    expect(container.textContent).not.toContain("token123");
    expect(/https?:\/\//.test(container.textContent ?? "")).toBe(false);

    act(() => radice?.unmount());
    radice = null;
    document.body.innerHTML = "";

    const updateAction = makeAction({
      title: 'Aggiorna addon "Streams Pro"',
      azione: "aggiorna",
      addonId: "com.example.streams",
      nome: "Streams Pro",
      versione: "0.5.0",
      versioneNuova: "0.9.1",
    });
    const updContainer = monta(
      <HitlCard
        action={updateAction}
        renderer={renderer}
        draft={updateAction.payload}
        onDraftChange={() => {}}
        busy={false}
        onConfirm={() => {}}
        onReject={() => {}}
      />,
    );
    expect(updContainer.textContent).toContain("Versione: 0.5.0 → 0.9.1");
  });

  test("ripristino mostra dettagli snapshot e la ricevuta distingue confermata/annullata", () => {
    const renderer = filmHitlRenderers["film.addon_stremio"]!;
    const restoreAction = makeAction({
      title: 'Ripristina snapshot addon "snap_1"',
      azione: "ripristina",
      snapshotId: "snap_1",
      snapshotCausa: "backup-manuale",
      snapshotCreatoIl: "2026-12-25T15:00:00.000Z",
      snapshotTotale: 3,
      totaleAddon: 2,
    });
    expect(renderer.getHeader(restoreAction.payload)).toEqual({
      label: "Ripristina snapshot addon",
      tone: "danger",
    });

    const container = monta(
      <HitlCard
        action={restoreAction}
        renderer={renderer}
        draft={restoreAction.payload}
        onDraftChange={() => {}}
        busy={false}
        onConfirm={() => {}}
        onReject={() => {}}
      />,
    );
    expect(container.textContent).toContain("Totale addon: 2 → 3");
    expect(container.textContent).toContain("Snapshot: snap_1");
    expect(container.textContent).toContain("Causa: backup-manuale");
    expect(container.textContent).toContain("pre-ripristino");

    act(() => radice?.unmount());
    radice = null;
    document.body.innerHTML = "";

    const ReceiptRow = renderer.ReceiptRow;
    const confermata = monta(
      <ReceiptRow
        action={makeAction(restoreAction.payload, "confirmed", {
          status: "ok",
          azione: "ripristina",
          message: 'Snapshot "snap_1" ripristinato (3 addon).',
        })}
      />,
    );
    expect(confermata.textContent).toContain('Snapshot "snap_1" ripristinato (3 addon).');

    act(() => radice?.unmount());
    radice = null;
    document.body.innerHTML = "";

    const annullata = monta(
      <ReceiptRow action={makeAction(restoreAction.payload, "rejected")} />,
    );
    expect(annullata.textContent).toContain(
      "Ripristino snapshot annullato: collezione invariata",
    );
  });
});
