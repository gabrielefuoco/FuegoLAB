/**
 * Tipi della superficie widget, **indipendenti da `@openuidev/*`**.
 *
 * La shell non deve importare i pacchetti di OpenUI (né i loro tipi): quello che le serve
 * è un evento di azione con questa forma. Così il giorno in cui si cambia motore, cambiano
 * due file — `WidgetRenderer` e `OpenUIRenderer` — e nient'altro.
 */
export interface WidgetAction {
  /** `continue_conversation` (default) o `open_url`. */
  type: string;
  /** Testo già pronto per l'utente: è anche ciò che si manda come turno. */
  humanFriendlyMessage: string;
  /** Valori dei campi del form, quando l'azione viene da un form. */
  formState?: Record<string, unknown>;
  params?: Record<string, unknown>;
}
