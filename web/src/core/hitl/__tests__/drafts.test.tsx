import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { PendingAction } from "@fuegolab/shared/hitl";
import { t } from "@/core/i18n/strings.it";
import {
  clearAllHitlDrafts,
  clearHitlDraft,
  getHitlDraft,
  getHitlDraftOrFallback,
  getHitlDraftsVersion,
  hasHitlDraft,
  patchHitlDraft,
  subscribeHitlDrafts,
} from "../drafts";
import { HitlCarousel } from "../HitlCarousel";
import { payloadSignature } from "../requestId";
import type { HitlRendererEntry } from "../types";

interface VotePayload {
  choice: "salta" | "promosso" | "bocciato";
  note?: string;
}

function makeVoteAction(
  overrides: Partial<PendingAction<VotePayload>> & Pick<PendingAction, "id">,
): PendingAction<VotePayload> {
  return {
    appId: "film",
    chatId: "c-1",
    turnId: "t-1",
    actionType: "film.vote",
    status: "pending",
    payload: { choice: "salta" },
    result: null,
    createdAt: "2026-12-24T10:00:00.000Z",
    resolvedAt: null,
    ...overrides,
  };
}

const voteRenderers: Record<string, HitlRendererEntry<VotePayload>> = {
  "film.vote": {
    getHeader: (draft) => ({ label: `Voto: ${draft.choice}`, tone: "accent" }),
    CardBody: ({ draft, disabled, onDraftChange }) => (
      <div>
        <span data-testid="choice">{draft.choice}</span>
        <button
          type="button"
          disabled={disabled}
          data-testid={`pick-promosso-${draft.choice}`}
          onClick={() => onDraftChange({ choice: "promosso", note: "ottimo" })}
        >
          Promosso
        </button>
      </div>
    ),
    ReceiptRow: ({ action }) => (
      <span data-testid="receipt">{action.status}</span>
    ),
  },
};

let radice: Root | null = null;
let host: HTMLDivElement;
let originalFetch: typeof globalThis.fetch;

beforeEach(() => {
  clearAllHitlDrafts();
  host = document.createElement("div");
  document.body.appendChild(host);
  originalFetch = globalThis.fetch;
});

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
  globalThis.fetch = originalFetch;
  clearAllHitlDrafts();
});

function mountCarousel(props: {
  actions: PendingAction[];
  onActionResolved?: (a: PendingAction) => void;
  disabled?: boolean;
}) {
  if (!radice) {
    radice = createRoot(host);
  }
  act(() => {
    radice!.render(
      <HitlCarousel
        actions={props.actions}
        renderers={voteRenderers}
        onActionResolved={props.onActionResolved ?? (() => {})}
        disabled={props.disabled}
      />,
    );
  });
}

function unmountCarousel() {
  act(() => radice?.unmount());
  radice = null;
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 10));
  });
}

describe("drafts store (unit)", () => {
  test("ritorna action.payload se non esiste un draft e fonde patch per actionId", () => {
    const a1 = makeVoteAction({ id: "a-1" });
    const a2 = makeVoteAction({ id: "a-2" });

    expect(getHitlDraftOrFallback(a1)).toEqual({ choice: "salta" });
    expect(hasHitlDraft("a-1")).toBe(false);

    patchHitlDraft("a-1", a1.payload, { choice: "promosso" });
    expect(hasHitlDraft("a-1")).toBe(true);
    expect(getHitlDraft("a-1")).toEqual({ choice: "promosso" });
    expect(getHitlDraftOrFallback(a2)).toEqual({ choice: "salta" });

    patchHitlDraft("a-1", a1.payload, { note: "bello" });
    expect(getHitlDraft("a-1")).toEqual({ choice: "promosso", note: "bello" });
  });

  test("clearHitlDraft notifica solo se la chiave esisteva", () => {
    let calls = 0;
    const unsub = subscribeHitlDrafts(() => {
      calls += 1;
    });
    const v0 = getHitlDraftsVersion();

    clearHitlDraft("inesistente");
    expect(calls).toBe(0);
    expect(getHitlDraftsVersion()).toBe(v0);

    patchHitlDraft("a-1", { choice: "salta" }, { choice: "bocciato" });
    expect(calls).toBe(1);
    expect(getHitlDraftsVersion()).toBe(v0 + 1);

    clearHitlDraft("a-1");
    expect(hasHitlDraft("a-1")).toBe(false);
    expect(calls).toBe(2);
    unsub();
  });
});

describe("HitlCarousel — draft persistenti al remount", () => {
  test("le scelte sopravvivono a unmount/remount e Conferma invia il payload modificato", async () => {
    const action = makeVoteAction({ id: "vote-1" });
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const resolved: PendingAction[] = [];

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      calls.push({ url: String(url), body });
      return new Response(
        JSON.stringify({
          ...action,
          status: "confirmed",
          payload: body.payload,
          resolvedAt: "2026-12-24T10:01:00.000Z",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    // 1. Prima istanza (es. bollo streaming)
    mountCarousel({ actions: [action], onActionResolved: (a) => resolved.push(a) });
    expect(host.querySelector('[data-testid="choice"]')?.textContent).toBe("salta");

    const pickBtn = host.querySelector("button")!;
    expect(pickBtn.textContent).toBe("Promosso");
    act(() => {
      pickBtn.click();
    });
    expect(host.querySelector('[data-testid="choice"]')?.textContent).toBe("promosso");

    // 2. Simula smontaggio streaming e rimontaggio nel messaggio storico
    unmountCarousel();
    mountCarousel({ actions: [action], onActionResolved: (a) => resolved.push(a) });
    expect(host.querySelector('[data-testid="choice"]')?.textContent).toBe("promosso");

    // 3. Conferma: deve inviare il draft modificato, non il default "salta"
    const confirmBtn = [...host.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === t("hitl.confirm"),
    )!;
    act(() => {
      confirmBtn.click();
    });
    await flush();

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("/api/actions/vote-1/confirm");
    expect(calls[0]!.body.payload).toEqual({ choice: "promosso", note: "ottimo" });
    expect(typeof calls[0]!.body.requestId).toBe("string");
    expect(resolved).toHaveLength(1);
    // Draft azzerato dopo conferma
    expect(hasHitlDraft("vote-1")).toBe(false);
    expect(payloadSignature(getHitlDraftOrFallback(action))).toBe(
      payloadSignature({ choice: "salta" }),
    );
  });

  test("dopo il rifiuto il draft è azzerato", async () => {
    const action = makeVoteAction({ id: "vote-rej" });
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          ...action,
          status: "rejected",
          resolvedAt: "2026-12-24T10:02:00.000Z",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as typeof fetch;

    mountCarousel({ actions: [action] });
    act(() => {
      host.querySelector("button")!.click();
    });
    expect(hasHitlDraft("vote-rej")).toBe(true);

    const rejectBtn = [...host.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === t("hitl.reject"),
    )!;
    act(() => {
      rejectBtn.click();
    });
    await flush();

    expect(hasHitlDraft("vote-rej")).toBe(false);
  });

  test("quando l'azione passa a expired/confirmed/rejected dall'esterno il draft è azzerato", () => {
    const action = makeVoteAction({ id: "vote-exp" });
    mountCarousel({ actions: [action] });
    act(() => {
      host.querySelector("button")!.click();
    });
    expect(hasHitlDraft("vote-exp")).toBe(true);

    mountCarousel({ actions: [{ ...action, status: "expired" }] });
    expect(hasHitlDraft("vote-exp")).toBe(false);
  });

  test("batch confirm invia i draft modificati dopo remount e li azzera", async () => {
    const a1 = makeVoteAction({ id: "batch-1" });
    const a2 = makeVoteAction({ id: "batch-2" });
    let capturedBody: Record<string, unknown> | null = null;

    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      capturedBody = init?.body ? JSON.parse(String(init.body)) : {};
      return new Response(
        JSON.stringify([
          { ...a1, status: "confirmed" },
          { ...a2, status: "confirmed" },
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    mountCarousel({ actions: [a1, a2] });
    const pickButtons = [...host.querySelectorAll("button")].filter(
      (b) => b.textContent === "Promosso",
    );
    expect(pickButtons).toHaveLength(2);
    act(() => {
      pickButtons[0]!.click();
    });

    // Remount
    unmountCarousel();
    mountCarousel({ actions: [a1, a2] });

    const batchBtn = [...host.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === t("hitl.batchConfirm", { count: 2 }),
    )!;
    act(() => {
      batchBtn.click();
    });
    await flush();

    expect(capturedBody).not.toBeNull();
    expect((capturedBody as unknown as { items: unknown[] }).items).toEqual([
      { id: "batch-1", payload: { choice: "promosso", note: "ottimo" } },
      { id: "batch-2", payload: { choice: "salta" } },
    ]);
    expect(hasHitlDraft("batch-1")).toBe(false);
    expect(hasHitlDraft("batch-2")).toBe(false);
  });

  test("disabled={true} (turno in streaming) rende la card non interattiva", () => {
    const a1 = makeVoteAction({ id: "stream-1" });
    const a2 = makeVoteAction({ id: "stream-2" });
    mountCarousel({ actions: [a1, a2], disabled: true });

    const buttons = [...host.querySelectorAll("button")];
    expect(buttons.length > 0).toBe(true);
    for (const button of buttons) {
      expect(button.disabled).toBe(true);
    }
    expect(host.innerHTML.includes("pointer-events-none")).toBe(true);
    expect(host.innerHTML.includes('aria-disabled="true"')).toBe(true);
  });
});
