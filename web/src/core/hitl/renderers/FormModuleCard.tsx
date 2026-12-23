import type {
  FormModulePayload,
  FormModuleResult,
} from "@fuegolab/shared/forms";
import type { PendingAction } from "@fuegolab/shared/hitl";
import { t } from "@/core/i18n/strings.it";
import { HitlReceiptRow } from "@/core/hitl/HitlReceiptRow";
import { extractFormValues } from "@/core/hitl/formValues";
import type { HitlCardBodyProps, HitlRendererEntry } from "@/core/hitl/types";
import { WidgetRenderer } from "@/core/widgets/WidgetRenderer";
import type { WidgetAction } from "@/core/widgets/types";

/**
 * Il renderer del Core per i **moduli** (mappa 12, ticket 228): l'azione HITL `core.form`
 * porta il programma OpenUI del modulo (`payload.ui`) e un titolo; il corpo lo disegna con
 * il `WidgetRenderer` (lo stesso confine verso `@openuidev/*` dei widget).
 *
 * Quando la persona preme il bottone del modulo, l'azione del widget consegna `formState`
 * (`{ [nomeDelForm]: { campo: { value } } }`): qui si estraggono i valori (`{ campo:
 * valore }`) e si **conferma la card in un gesto solo** (`onSubmit`), senza passare dal
 * «Conferma» generico — che per questo tipo non si disegna (`submitsInBody`).
 */
function FormModuleBody({
  draft,
  disabled,
  onDraftChange,
  onSubmit,
}: HitlCardBodyProps<FormModulePayload>) {
  const subtitle =
    typeof draft?.subtitle === "string" && draft.subtitle.trim()
      ? draft.subtitle.trim()
      : null;
  const ui = typeof draft?.ui === "string" ? draft.ui : "";

  const handleAction = (event: WidgetAction) => {
    if (disabled) return;
    // Solo l'invio del modulo conferma: un @OpenUrl (o un'altra azione) non è un invio.
    if (event.type !== "continue_conversation") return;
    const values = extractFormValues(event.formState);
    onDraftChange({ values });
    onSubmit?.({ values });
  };

  return (
    <div className="space-y-3">
      {subtitle ? <p className="text-meta text-secondary">{subtitle}</p> : null}
      {ui ? (
        <WidgetRenderer response={ui} onAction={handleAction} />
      ) : (
        <p className="text-meta text-muted">{t("forms.empty")}</p>
      )}
    </div>
  );
}

function titleOf(draft: unknown): string {
  if (draft && typeof draft === "object") {
    const title = (draft as Partial<FormModulePayload>).title;
    if (typeof title === "string" && title.trim()) return title.trim();
  }
  return t("forms.cardTitle");
}

function FormModuleReceipt({
  action,
}: {
  action: PendingAction<FormModulePayload>;
}) {
  const result = action.result as FormModuleResult | null | undefined;
  const count =
    action.status === "confirmed" &&
    result &&
    typeof result.values === "object" &&
    result.values !== null
      ? Object.keys(result.values).length
      : null;
  return (
    <HitlReceiptRow
      status={action.status}
      title={titleOf(action.payload)}
      summary={
        count === null
          ? undefined
          : count === 1
            ? t("forms.receiptSummaryOne")
            : t("forms.receiptSummary", { count })
      }
    />
  );
}

export const formModuleRenderer: HitlRendererEntry<FormModulePayload> = {
  getHeader: (draft) => ({ label: titleOf(draft), tone: "accent" }),
  CardBody: FormModuleBody,
  ReceiptRow: FormModuleReceipt,
  // Il modulo porta il suo bottone di invio: il «Conferma» della card non si disegna.
  submitsInBody: true,
};
