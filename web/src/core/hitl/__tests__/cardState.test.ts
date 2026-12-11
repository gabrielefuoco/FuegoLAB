import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PendingAction } from "@fuegolab/shared/hitl";
import { t } from "@/core/i18n/strings.it";
import { hitlCardPresentation } from "../cardState";
import { HitlCarousel } from "../HitlCarousel";
import type { HitlRendererEntry } from "../types";

/**
 * Ticket 146: una card scaduta è **tutta grigia**, senza Conferma/Scarta, non modificabile,
 * con l'etichetta "Scaduta" — e resta al suo posto. Il colore e l'assenza dei pulsanti sono
 * parte del contratto: se la card sembra confermabile, l'utente prende un 409.
 */

function makeAction(
  overrides: Partial<PendingAction> & Pick<PendingAction, "id" | "status">,
): PendingAction {
  return {
    appId: "demo",
    chatId: "c-1",
    turnId: "t-1",
    actionType: "demo.log",
    payload: { note: "nota" },
    result: null,
    createdAt: "2026-01-01T10:00:00.000Z",
    resolvedAt: null,
    ...overrides,
  };
}

const renderers: Record<string, HitlRendererEntry<any>> = {
  "demo.log": {
    getHeader: () => ({ label: "Registra pasto", tone: "accent" }),
    CardBody: ({ draft, disabled }) =>
      createElement("input", {
        readOnly: true,
        disabled,
        defaultValue: String((draft as { note?: string }).note ?? ""),
      }),
    ReceiptRow: () => createElement("span", null, "ricevuta"),
  },
};

function renderCarousel(action: PendingAction): string {
  return renderToStaticMarkup(
    createElement(HitlCarousel, {
      actions: [action],
      renderers,
      onActionResolved: () => {},
    }),
  );
}

describe("hitlCardPresentation (pure)", () => {
  test("pending è interattiva, con pulsanti e senza badge", () => {
    const p = hitlCardPresentation("pending");
    expect(p.asCard).toBe(true);
    expect(p.editable).toBe(true);
    expect(p.showButtons).toBe(true);
    expect(p.showExpiredBadge).toBe(false);
    expect(p.surfaceClassName.includes("grayscale")).toBe(false);
  });

  test("expired è grigia, non modificabile, senza pulsanti e con badge", () => {
    const p = hitlCardPresentation("expired");
    expect(p.asCard).toBe(true);
    expect(p.editable).toBe(false);
    expect(p.showButtons).toBe(false);
    expect(p.showExpiredBadge).toBe(true);
    // "Grigia" è letterale: desaturazione + opacità ridotta sulla superficie.
    expect(p.surfaceClassName.includes("grayscale")).toBe(true);
    expect(p.surfaceClassName.includes("opacity-60")).toBe(true);
  });

  test("confirmed/rejected non sono card: sono righe di ricevuta", () => {
    for (const status of ["confirmed", "rejected"] as const) {
      const p = hitlCardPresentation(status);
      expect(p.asCard).toBe(false);
      expect(p.editable).toBe(false);
      expect(p.showButtons).toBe(false);
    }
  });

  test('l\'etichetta di stato è tradotta in "Scaduta"', () => {
    expect(t("hitl.statusExpired")).toBe("Scaduta");
  });
});

describe("HitlCarousel — card scaduta (SSR)", () => {
  test("card expired: grigia, etichetta Scaduta, corpo disabilitato, nessun pulsante", () => {
    const markup = renderCarousel(makeAction({ id: "a-exp", status: "expired" }));

    expect(markup.includes("Scaduta")).toBe(true);
    expect(markup.includes("Registra pasto")).toBe(true);
    expect(markup.includes("grayscale")).toBe(true);
    expect(markup.includes("opacity-60")).toBe(true);
    expect(markup.includes("pointer-events-none")).toBe(true);
    expect(markup.includes("disabled")).toBe(true);
    // Nessuna azione possibile: niente Conferma, niente Scarta, niente batch.
    expect(markup.includes(t("hitl.confirm"))).toBe(false);
    expect(markup.includes(t("hitl.reject"))).toBe(false);
    expect(markup.includes(t("hitl.batchConfirm", { count: 1 }))).toBe(false);
    // Spiegazione al posto dei pulsanti.
    expect(markup.includes(t("hitl.expiredHint"))).toBe(true);
  });

  test("card pending continua a offrire Conferma e Scarta", () => {
    const markup = renderCarousel(makeAction({ id: "a-pen", status: "pending" }));

    expect(markup.includes(t("hitl.confirm"))).toBe(true);
    expect(markup.includes(t("hitl.reject"))).toBe(true);
    expect(markup.includes("grayscale")).toBe(false);
    expect(markup.includes("Scaduta")).toBe(false);
  });
});
