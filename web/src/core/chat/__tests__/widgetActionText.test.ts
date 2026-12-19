import { describe, expect, test } from "bun:test";
import { widgetActionText } from "../ChatWorkspace";

/**
 * QA1 BUG-2: le azioni dei widget senza campi arrivano con `formState: {}` (oggetto
 * vuoto, quindi truthy). Il messaggio inviato in chat non deve portarsi dietro il
 * suffisso tecnico `\n\nValori del form: {}`.
 */
describe("widgetActionText", () => {
  test("senza valori del form non accoda il suffisso (formState {} o assente)", () => {
    const message = "Aggiungi «PARÉMI» (Bäckerstraße 10) come tappa al Giorno 2";
    expect(
      widgetActionText({
        type: "continue_conversation",
        humanFriendlyMessage: message,
        formState: {},
      }),
    ).toBe(message);
    expect(
      widgetActionText({
        type: "continue_conversation",
        humanFriendlyMessage: message,
      }),
    ).toBe(message);
    expect(
      widgetActionText({
        type: "continue_conversation",
        humanFriendlyMessage: message,
      }),
    ).not.toContain("Valori del form");
  });

  test("con campi veri i valori viaggiano nel messaggio", () => {
    expect(
      widgetActionText({
        type: "continue_conversation",
        humanFriendlyMessage: "Salva la scheda",
        formState: { rating: 8.5, status: "read" },
      }),
    ).toBe('Salva la scheda\n\nValori del form: {"rating":8.5,"status":"read"}');
  });
});
