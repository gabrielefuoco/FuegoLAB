import { FileText, Pin } from "lucide-react";
import type { ArtifactDto, PinPagePayload } from "@fuegolab/shared/artifacts";
import type { PendingAction } from "@fuegolab/shared/hitl";
import type { HitlCardBodyProps, HitlRendererEntry } from "@/core/hitl/types";
import { t } from "@/core/i18n/strings.it";
import { WidgetRenderer } from "@/core/widgets/WidgetRenderer";
import { WidgetShell } from "@/core/widgets/WidgetShell";
import { useWidgetSources } from "@/core/widgets/SourcesContext";

/**
 * `pin_page`: la card con cui l'agente propone di fare di un widget una pagina.
 *
 * Il corpo **disegna il widget vero**, non uno screenshot né una descrizione: chi decide
 * deve vedere esattamente quello che finirà nel pannello Artefatti. E lo disegna con le
 * stesse sorgenti della chat (`Query(...)` risolte dal contesto), perché un'anteprima con
 * dati finti non è un'anteprima: è un'altra cosa, e la persona confermerebbe quella.
 *
 * Il renderer è **del core**: un'app che dichiara `capabilities.ui` lo riceve da
 * `AppWorkspace`, senza registrarlo. Il plugin non sa che le pagine esistono.
 */
function PinPageBody({ draft, disabled }: HitlCardBodyProps<PinPagePayload>) {
  const toolProvider = useWidgetSources();

  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2">
        <FileText className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
        <div className="min-w-0">
          <p className="truncate text-title font-medium text-primary">{draft.title}</p>
          <p className="text-meta text-muted">{t("hitl.pinPageProposal")}</p>
        </div>
      </div>

      {/* Il widget è la card: nessuna cornice aggiuntiva (DESIGN.md → «niente card dentro card»). */}
      <WidgetShell
        variant="proposal"
        {...(disabled ? { className: "pointer-events-none opacity-60" } : {})}
      >
        <WidgetRenderer
          response={draft.spec}
          {...(toolProvider ? { toolProvider } : {})}
        />
      </WidgetShell>
    </div>
  );
}

function PinPageReceipt({ action }: { action: PendingAction<PinPagePayload> }) {
  const created = (action.result ?? null) as ArtifactDto | null;
  const title = created?.title ?? action.payload?.title ?? t("hitl.pinPageFallbackTitle");
  const pinned = action.status === "confirmed";

  return (
    <div className="flex items-center gap-2 text-meta">
      <Pin className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden />
      <span className="min-w-0 flex-1 truncate text-primary">{title}</span>
      <span className="shrink-0 text-micro text-muted">
        {pinned ? t("hitl.pinPagePinned") : t("hitl.pinPageRejected")}
      </span>
    </div>
  );
}

export const pinPageRenderer: HitlRendererEntry<PinPagePayload> = {
  getHeader: () => ({ label: t("hitl.pinPageLabel"), tone: "accent" }),
  CardBody: PinPageBody,
  ReceiptRow: PinPageReceipt,
};
