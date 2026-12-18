import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PendingAction } from "@fuegolab/shared/hitl";
import type { TripsItineraryPayload } from "../../types";
import {
  TRIPS_ITINERARY_ACTION,
  tripsHitlRenderers,
} from "../hitl/tripsHitlRenderers";

function action<T>(
  payload: T,
  overrides: Partial<PendingAction<T>> = {},
): PendingAction<T> {
  return {
    id: "act-1",
    appId: "trips",
    chatId: "chat-1",
    turnId: "turn-1",
    actionType: TRIPS_ITINERARY_ACTION,
    status: "pending",
    payload,
    result: null,
    createdAt: "2026-12-17T10:00:00.000Z",
    ...overrides,
  } as PendingAction<T>;
}

const payload: TripsItineraryPayload = {
  summary: "Quattro giorni a Vienna",
  operations: [
    {
      op: "create_day",
      label: "Giorno 1 — 14 gennaio · ancora Vienna",
      title: "Giorno 1",
      dateStr: "14 gennaio",
    },
    {
      op: "delete_trip_stage",
      label: "Elimina la tappa «Vecchio mercato»",
      stageId: "s-1",
    },
  ],
};

describe("card HITL Viaggi: trips.itinerary", () => {
  test("l'header è l'etichetta breve della card, non il sommario", () => {
    const renderer = tripsHitlRenderers[TRIPS_ITINERARY_ACTION]!;
    // Il sommario lungo resta nel corpo (dove va a capo): nel `Chip` dell'header, che non
    // va a capo, usciva dal bordo della card a 390px.
    expect(renderer.getHeader(payload)).toEqual({
      label: "Itinerario",
      tone: "accent",
    });
    expect(
      renderer.getHeader({ summary: "  ", operations: [] }).label,
    ).toBe("Itinerario");
  });

  test("il corpo elenca i passi con le etichette dell'agente", () => {
    const renderer = tripsHitlRenderers[TRIPS_ITINERARY_ACTION]!;
    const html = renderToStaticMarkup(
      createElement(renderer.CardBody, {
        action: action(payload),
        draft: payload,
        onDraftChange: () => {},
        disabled: false,
      }),
    );
    expect(html).toContain("Quattro giorni a Vienna");
    expect(html).toContain("Giorno 1 — 14 gennaio · ancora Vienna");
    expect(html).toContain("Elimina la tappa «Vecchio mercato»");
  });

  test("oltre il tetto si mostra la coda come «…e altri N»", () => {
    const renderer = tripsHitlRenderers[TRIPS_ITINERARY_ACTION]!;
    const many: TripsItineraryPayload = {
      summary: "Piano lungo",
      operations: Array.from({ length: 30 }, (_, index) => ({
        op: "create_day" as const,
        label: `Giorno ${index + 1}`,
        title: `Giorno ${index + 1}`,
      })),
    };
    const html = renderToStaticMarkup(
      createElement(renderer.CardBody, {
        action: action(many),
        draft: many,
        onDraftChange: () => {},
        disabled: false,
      }),
    );
    expect(html).toContain("Giorno 24");
    expect(html).not.toContain("Giorno 25");
    expect(html).toContain("…e altri 6 passi");
  });

  test("la ricevuta dice cosa è stato fatto (esito del commit o sommario)", () => {
    const renderer = tripsHitlRenderers[TRIPS_ITINERARY_ACTION]!;
    const html = renderToStaticMarkup(
      createElement(renderer.ReceiptRow, {
        action: action(payload, {
          status: "confirmed",
          result: {
            summary: "Fatto: 4 giorni",
            createdDayIds: ["d1"],
            updatedDayIds: [],
            deletedDayIds: [],
            createdStageIds: [],
            updatedStageIds: [],
            deletedStageIds: [],
            ungeocodedStageIds: [],
          },
        }),
      }),
    );
    expect(html).toContain("Fatto: 4 giorni");
    expect(html).toContain("2 passi");
  });
});
