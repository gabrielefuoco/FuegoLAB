import { afterEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { FORM_ACTION_TYPE, type FormModulePayload } from "@fuegolab/shared/forms";
import type { PendingAction } from "@fuegolab/shared/hitl";
import { AuthProvider } from "@/core/auth/AuthContext";
import { ThemeProvider } from "@/core/theme/ThemeProvider";
import { HitlCard } from "../HitlCard";
import { extractFormValues } from "../formValues";
import { coreHitlRenderers } from "../renderers";

/**
 * I moduli del Core (ticket 228): l'estrazione dei valori dallo `formState` di OpenUI, e
 * la card che disegna il modulo, lascia il solo «Scarta» e conferma in un gesto col
 * bottone del modulo (i valori arrivano a `onConfirm` come patch sul payload).
 */

const UI = [
  'root = Form("profilo", btns, [f1])',
  'f1 = FormControl("Altezza", Input("heightCm", "178", "number"))',
  'btns = Buttons([Button("Continua", @ToAssistant("Profilo compilato"))])',
].join("\n");

let radice: Root | null = null;

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
});

function propsReact(el: Element): Record<string, (...args: never[]) => unknown> {
  const chiave = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
  return chiave
    ? ((el as unknown as Record<string, Record<string, (...args: never[]) => unknown>>)[
        chiave
      ] ?? {})
    : {};
}

async function flush(ms = 40) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

async function attendi(condizione: () => boolean, timeoutMs = 4000): Promise<void> {
  const fine = Date.now() + timeoutMs;
  while (Date.now() < fine) {
    if (condizione()) return;
    await flush();
  }
  throw new Error("Timeout in attesa della condizione UI");
}

describe("extractFormValues", () => {
  test("scarta il nome del form e l'involucro { value } dei campi", () => {
    expect(
      extractFormValues({
        profilo: {
          heightCm: { value: "178" },
          goalType: { value: "recomp" },
        },
      }),
    ).toEqual({ heightCm: "178", goalType: "recomp" });
  });

  test("valori composti: slider (array), chip multiple (array), caselle (oggetto)", () => {
    expect(
      extractFormValues({
        checkin: {
          energyLevel: { value: [4] },
          excluded: { value: ["lattosio", "glutine"] },
          consent: { value: { privacy: true } },
        },
      }),
    ).toEqual({
      energyLevel: [4],
      excluded: ["lattosio", "glutine"],
      consent: { privacy: true },
    });
  });

  test("accetta anche il caso piatto e i vuoti", () => {
    expect(extractFormValues({ heightCm: "178" })).toEqual({ heightCm: "178" });
    expect(extractFormValues({ heightCm: { value: 178 } })).toEqual({
      heightCm: 178,
    });
    expect(extractFormValues({})).toEqual({});
    expect(extractFormValues(undefined)).toEqual({});
  });
});

describe("la card di un modulo (core.form)", () => {
  test("c'è un renderer del Core registrato per core.form", () => {
    expect(Boolean(coreHitlRenderers[FORM_ACTION_TYPE])).toBe(true);
  });

  test("disegna il modulo, lascia solo «Scarta» e conferma col bottone del modulo", async () => {
    const conferme: Array<Record<string, unknown> | undefined> = [];
    const scarti: number[] = [];
    const azione: PendingAction<FormModulePayload> = {
      id: "act-1",
      appId: "prova",
      chatId: "chat-1",
      turnId: "turn-1",
      actionType: FORM_ACTION_TYPE,
      status: "pending",
      payload: { title: "Il tuo profilo", subtitle: "6 numeri", ui: UI },
      createdAt: "2026-12-23T10:00:00.000Z",
    };

    const host = document.createElement("div");
    document.body.appendChild(host);
    radice = createRoot(host);
    act(() => {
      radice!.render(
        <AuthProvider>
          <ThemeProvider>
            <HitlCard
              action={azione}
              renderer={coreHitlRenderers[FORM_ACTION_TYPE]}
              draft={azione.payload}
              onDraftChange={() => {}}
              busy={false}
              onConfirm={(patch) => conferme.push(patch)}
              onReject={() => scarti.push(1)}
            />
          </ThemeProvider>
        </AuthProvider>,
      );
    });

    // Il widget è lazy: si aspetta il campo e il bottone del modulo.
    await attendi(() => host.querySelector("input") !== null);
    expect(host.textContent).toContain("Il tuo profilo");
    expect(host.textContent).toContain("6 numeri");

    // Un solo bottone di conferma: quello del modulo. Della card resta solo «Scarta».
    const bottoni = [...host.querySelectorAll("button")];
    expect(bottoni.some((b) => b.textContent?.trim() === "Scarta")).toBe(true);
    expect(bottoni.some((b) => b.textContent?.trim() === "Conferma")).toBe(false);

    const input = host.querySelector("input") as HTMLInputElement;
    const onChange = propsReact(input).onChange as (e: unknown) => void;
    act(() => {
      onChange({ target: { value: "178" } });
    });

    const invia = bottoni.find((b) => b.textContent?.trim() === "Continua");
    expect(invia instanceof HTMLButtonElement).toBe(true);
    act(() => {
      invia!.click();
    });
    await flush(60);

    expect(scarti).toHaveLength(0);
    expect(conferme).toHaveLength(1);
    expect(conferme[0]).toEqual({ values: { heightCm: "178" } });
  });

  test("Scarta rifiuta senza confermare", async () => {
    const conferme: unknown[] = [];
    let rifiuti = 0;
    const azione: PendingAction<FormModulePayload> = {
      id: "act-2",
      appId: "prova",
      chatId: "chat-1",
      turnId: "turn-1",
      actionType: FORM_ACTION_TYPE,
      status: "pending",
      payload: { title: "Modulo", ui: UI },
      createdAt: "2026-12-23T10:00:00.000Z",
    };
    const host = document.createElement("div");
    document.body.appendChild(host);
    radice = createRoot(host);
    act(() => {
      radice!.render(
        <AuthProvider>
          <ThemeProvider>
            <HitlCard
              action={azione}
              renderer={coreHitlRenderers[FORM_ACTION_TYPE]}
              draft={azione.payload}
              onDraftChange={() => {}}
              busy={false}
              onConfirm={(patch) => conferme.push(patch)}
              onReject={() => {
                rifiuti += 1;
              }}
            />
          </ThemeProvider>
        </AuthProvider>,
      );
    });
    await attendi(() => host.querySelector("input") !== null);
    const scarta = [...host.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Scarta",
    )!;
    act(() => {
      scarta.click();
    });
    expect(rifiuti).toBe(1);
    expect(conferme).toHaveLength(0);
  });
});
