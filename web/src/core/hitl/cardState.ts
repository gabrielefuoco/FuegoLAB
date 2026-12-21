import type { PendingActionStatus } from "@fuegolab/shared/hitl";

/**
 * Stato di presentazione di una card HITL (ticket 146).
 *
 * Il colore e l'assenza dei pulsanti **sono parte del contratto**, non estetica: se una
 * card scaduta sembra confermabile, l'utente crede di poterla confermare e prende un 409.
 *
 * - `pending`  → card interattiva, con Conferma/Scarta;
 * - `expired`  → card **tutta grigia**, nessun pulsante, corpo non modificabile, etichetta
 *                "Scaduta". Resta **nella posizione in cui è nata** (stesso turno);
 * - `confirmed`/`rejected` → non è una card: è una riga di ricevuta (`ReceiptRow`).
 */
export interface HitlCardPresentation {
  /** La card si disegna come card (vero solo per `pending` ed `expired`). */
  asCard: boolean;
  /** Il corpo della card (`CardBody`) è modificabile. */
  editable: boolean;
  /** Mostra i pulsanti Conferma/Scarta. */
  showButtons: boolean;
  /** Mostra il badge di stato "Scaduta". */
  showExpiredBadge: boolean;
  /**
   * Classi della superficie chiusa: desatura tutto (testo, badge interni, campi) e abbassa
   * l'opacità, così la card si legge come "chiusa" a colpo d'occhio.
   */
  surfaceClassName: string;
}

const INTERACTIVE: HitlCardPresentation = {
  asCard: true,
  editable: true,
  showButtons: true,
  showExpiredBadge: false,
  surfaceClassName: "border-accent-border bg-surface",
};

const EXPIRED: HitlCardPresentation = {
  asCard: true,
  editable: false,
  showButtons: false,
  showExpiredBadge: true,
  surfaceClassName: "border-subtle bg-elevated opacity-60 grayscale",
};

const RECEIPT: HitlCardPresentation = {
  asCard: false,
  editable: false,
  showButtons: false,
  showExpiredBadge: false,
  surfaceClassName: "",
};

export function hitlCardPresentation(
  status: PendingActionStatus,
): HitlCardPresentation {
  if (status === "expired") return EXPIRED;
  if (status === "pending") return INTERACTIVE;
  return RECEIPT;
}
