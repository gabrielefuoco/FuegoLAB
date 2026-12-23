import type { ComponentType } from "react";
import type { PendingAction } from "@fuegolab/shared/hitl";

export interface HitlCardBodyProps<TPayload = unknown> {
  action: PendingAction<TPayload>;
  draft: TPayload;
  onDraftChange: (patch: Partial<TPayload>) => void;
  disabled: boolean;
  /**
   * Conferma la card con questo patch sul payload (ticket 228): il corpo del modulo
   * consegna i valori compilati e conferma in un gesto solo, come fa una card con i suoi
   * campi. Assente per i renderer che si limitano a mostrare qualcosa da confermare.
   */
  onSubmit?: (patch?: Partial<TPayload>) => void;
}

export interface HitlRendererEntry<TPayload = unknown> {
  getHeader: (draft: TPayload) => {
    label: string;
    tone: "accent" | "neutral" | "danger";
  };
  CardBody: ComponentType<HitlCardBodyProps<TPayload>>;
  ReceiptRow: ComponentType<{
    action: PendingAction<TPayload>;
    onQuickEdit?: () => void;
  }>;
  /**
   * Il corpo della card porta il suo bottone di invio (`onSubmit`): la card non disegna il
   * suo «Conferma» (resterebbero due bottoni primari) e lascia solo «Scarta».
   */
  submitsInBody?: boolean;
}
