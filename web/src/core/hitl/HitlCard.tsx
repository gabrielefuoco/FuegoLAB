import type { PendingAction } from "@fuegolab/shared/hitl";
import { t } from "@/core/i18n/strings.it";
import { Button, Chip, ErrorBanner, cn } from "@/core/ui";
import type { ChipTone } from "@/core/ui";
import { hitlCardPresentation } from "./cardState";
import type { HitlRendererEntry } from "./types";

/**
 * Una card HITL: `pending` interattiva, `expired` grigia e chiusa.
 *
 * Estratta da `HitlCarousel` (ticket 168) perché la stessa card vive in **due** posti — la
 * bolla della chat e l'inbox del launcher — e deve restare una sola implementazione: cosa
 * mostrare lo decide `hitlCardPresentation`, l'etichetta e il corpo li dà il renderer del
 * plugin, i pulsanti sono sempre Conferma/Scarta.
 *
 * La card vive dentro la bolla dell'assistente: `BookUpsertBody` & co. mostrerebbero i loro
 * blocchi con i soli `gap` come "box" figli. Qui si neutralizzano gli stili da bolla
 * (`bg-surface`, `rounded-*`, `border-*`, `shadow-*`) che vengono ereditati dal contenitore.
 */
export interface HitlCardProps {
  action: PendingAction;
  /** Il renderer dichiarato dal plugin per `action.actionType`; assente = azione non supportata. */
  renderer?: HitlRendererEntry<any>;
  /** Il payload in modifica (in chat può essere stato ritoccato prima di confermare). */
  draft: unknown;
  onDraftChange: (patch: Partial<unknown>) => void;
  /** Conferma o scarto in corso: i pulsanti si spengono. */
  busy: boolean;
  /** Solo la conferma di **questa** azione è in corso: è il pulsante a dire «Salvo...». */
  confirming?: boolean;
  error?: string;
  /** `patch` fonde i valori nel payload prima di confermare (ticket 228: i moduli). */
  onConfirm: (patch?: Record<string, unknown>) => void;
  onReject: () => void;
  /**
   * `chat`: la card sta nello scroller orizzontale del carosello (440px, `snap-start`).
   * `full`: sta in una colonna — l'inbox del launcher — e prende tutta la larghezza:
   * a 390px una scheda da 440 sarebbe tagliata.
   */
  variant?: "chat" | "full";
}

export function statusLabel(status: PendingAction["status"]): string {
  if (status === "confirmed") return t("hitl.statusConfirmed");
  if (status === "rejected") return t("hitl.statusRejected");
  if (status === "expired") return t("hitl.statusExpired");
  return t("hitl.statusPending");
}

export function HitlCard({
  action,
  renderer,
  draft,
  onDraftChange,
  busy,
  confirming = false,
  error,
  onConfirm,
  onReject,
  variant = "chat",
}: HitlCardProps) {
  const presentation = hitlCardPresentation(action.status);

  /* Il badge vive solo nella bolla: dentro la card il `getHeader` del renderer serve
     la sua etichetta, senza badge duplicati. */
  const header = renderer?.getHeader(draft);
  // Il tono si passa a `Chip`, non come classi: due utility di colore si contendono la
  // vittoria per ordine nel CSS, non per ordine nell'attributo — e il badge usciva del
  // colore sbagliato a seconda di come Tailwind ordinava il foglio.
  const headerTone: ChipTone | undefined =
    header?.tone === "danger"
      ? "danger"
      : header?.tone === "accent"
        ? "accent"
        : undefined;

  const shell = cn(
    // `chat-enter`: la card entra con la stessa dissolvenza+rise delle bolle (vocabolario di
    // `chat-motion.css`). Un'animazione al mount, quindi non si riavvia quando la card passa
    // da `pending` a confermata/rifiutata né quando cambia il payload in modifica.
    "chat-enter flex w-full flex-col justify-between overflow-hidden rounded-control border p-4 shadow-soft",
    // Nel carosello della chat la card è un'unità che scorre da sola.
    variant === "chat" && "shrink-0 snap-start",
    variant === "chat" && "sm:w-[440px]",
    presentation.surfaceClassName,
  );

  if (!renderer) {
    return (
      <div className={cn(shell, "text-meta text-muted")}>
        {t("hitl.unsupportedAction", { actionType: action.actionType })}
      </div>
    );
  }

  const CardBody = renderer.CardBody;
  // Il modulo porta il suo bottone di invio dentro il corpo: il «Conferma» della card
  // sarebbe un secondo primario per lo stesso gesto, quindi resta solo «Scarta».
  const submitsInBody = renderer.submitsInBody === true;

  const isEditable = presentation.editable && !busy;

  return (
    <div className={shell}>
      <div>
        <div className="mb-3 flex items-center justify-between gap-2">
          <Chip size="sm" {...(headerTone ? { tone: headerTone } : {})}>
            {header?.label}
          </Chip>
          {presentation.showExpiredBadge && (
            <Chip size="sm">{statusLabel(action.status)}</Chip>
          )}
        </div>

        {/* Fondale neutro per il corpo della scheda: neutralizza i blocchi
            `bg-surface`/`rounded-*`/`border-*`/`shadow-*` che il renderer del plugin usa
            quando vive fuori dalla card, così non si vedono box annidati. */}
        <div
          className={cn(!isEditable && "pointer-events-none")}
          aria-disabled={!isEditable}
        >
          <CardBody
            action={action}
            draft={draft}
            disabled={!isEditable}
            onDraftChange={onDraftChange}
            onSubmit={(patch) => onConfirm(patch)}
          />
        </div>
      </div>

      {/* Chi l'ha proposta e chi l'ha decisa (ticket 174): nella chat dell'istanza sono
          due persone diverse, e la card dice chi è chi. */}
      {(action.proposedBy || action.decidedBy) && (
        <p className="mt-3 text-micro text-muted">
          {[
            action.proposedBy
              ? t("hitl.proposedBy", { name: action.proposedBy.name })
              : null,
            action.decidedBy
              ? action.status === "rejected"
                ? t("hitl.rejectedBy", { name: action.decidedBy.name })
                : t("hitl.confirmedBy", { name: action.decidedBy.name })
              : null,
          ]
            .filter((part): part is string => Boolean(part))
            .join(" · ")}
        </p>
      )}

      {presentation.showButtons ? (
        <div className="mt-4 flex items-center gap-2 border-t border-subtle pt-3">
          <Button
            variant="secondary"
            size="sm"
            className="flex-1"
            disabled={busy}
            onClick={onReject}
          >
            {t("hitl.reject")}
          </Button>
          {submitsInBody ? null : (
            <Button
              variant="primary"
              size="sm"
              className="flex-1"
              disabled={busy}
              loading={confirming}
              onClick={() => onConfirm()}
            >
              {confirming ? t("hitl.saving") : t("hitl.confirm")}
            </Button>
          )}
        </div>
      ) : (
        presentation.showExpiredBadge && (
          <div className="mt-4 border-t border-subtle pt-3 text-micro text-muted">
            {t("hitl.expiredHint")}
          </div>
        )
      )}

      {error && (
        <ErrorBanner size="sm" message={error} className="chat-enter-fast mt-2" />
      )}
    </div>
  );
}
