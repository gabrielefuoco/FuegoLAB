import { useMemo, useRef, useState } from "react";
import type {
  BatchConfirmRequest,
  BatchPartialResponse,
  ConfirmActionRequest,
  HitlErrorResponse,
  PendingAction,
} from "@fuegolab/shared/hitl";
import { t } from "@/core/i18n/strings.it";
import { PIN_PAGE_ACTION_TYPE } from "@fuegolab/shared/artifacts";
import { Button, Chip, cn } from "@/core/ui";
import type { ChipTone } from "@/core/ui";
import { HitlRequestIdStore, payloadSignature } from "./requestId";
import { hitlCardPresentation, type HitlCardPresentation } from "./cardState";
import type { HitlRendererEntry } from "./types";

export interface HitlCarouselProps {
  actions: PendingAction[];
  renderers: Record<string, HitlRendererEntry<any>>;
  onActionResolved: (updated: PendingAction) => void;
  onActionsCommitted?: (committed: PendingAction[]) => void;
  onUnauthorized?: () => void;
}

const BATCH_REQUEST_KEY = "__batch__";

interface HitlErrorInfo {
  message: string;
  code?: string;
  currentAction?: PendingAction;
}

async function readHitlError(
  res: Response,
  fallback: string,
): Promise<HitlErrorInfo> {
  if (res.status === 401) {
    return { message: t("chat.sessionExpired") };
  }
  try {
    const body = (await res.json()) as Partial<HitlErrorResponse>;
    return {
      message: body.reason ?? body.message ?? `${fallback} (${res.status})`,
      code: typeof body.code === "string" ? body.code : undefined,
      currentAction: body.currentAction,
    };
  } catch {
    // ignore non-JSON errors
  }
  return { message: `${fallback} (${res.status})` };
}

function statusLabel(status: PendingAction["status"]): string {
  if (status === "confirmed") return t("hitl.statusConfirmed");
  if (status === "rejected") return t("hitl.statusRejected");
  if (status === "expired") return t("hitl.statusExpired");
  return t("hitl.statusPending");
}

export function HitlCarousel({
  actions,
  renderers,
  onActionResolved,
  onActionsCommitted,
  onUnauthorized,
}: HitlCarouselProps) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const requestIdsRef = useRef(new HitlRequestIdStore());
  const [activeIndex, setActiveIndex] = useState(0);
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({});
  const [batchBusy, setBatchBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [itemErrors, setItemErrors] = useState<Record<string, string>>({});
  const [drafts, setDrafts] = useState<Record<string, unknown>>({});

  const pendingActions = useMemo(
    () => actions.filter((a) => a.status === "pending"),
    [actions],
  );

  /**
   * Scadute (ticket 146): restano card, ma grigie e senza pulsanti. Non entrano nel batch
   * e non contano nel contatore del batch: sono già chiuse.
   */
  const expiredActions = useMemo(
    () => actions.filter((a) => a.status === "expired"),
    [actions],
  );

  const resolvedActions = useMemo(
    () =>
      actions.filter(
        (a) => a.status === "confirmed" || a.status === "rejected",
      ),
    [actions],
  );

  const getDraft = (action: PendingAction): unknown =>
    action.id in drafts ? drafts[action.id] : action.payload;

  const patchDraft = (
    id: string,
    current: unknown,
    patch: Partial<unknown>,
  ) => {
    setDrafts((prev) => {
      const base = id in prev ? prev[id] : current;
      const baseObj = typeof base === "object" && base !== null ? base : {};
      const patchObj = typeof patch === "object" && patch !== null ? patch : {};
      return {
        ...prev,
        [id]: { ...baseObj, ...patchObj },
      };
    });
  };

  const clearItemError = (id: string) => {
    setItemErrors((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  /**
   * 409 con `currentAction`: il server conosce già lo stato reale (un altro
   * dispositivo ha confermato/scartato). Si aggiorna la card invece di mostrare
   * un errore generico.
   */
  const reconcileConflict = (actionId: string, error: HitlErrorInfo): void => {
    if (error.currentAction) {
      requestIdsRef.current.forget(actionId);
      onActionResolved(error.currentAction);
      setErrorMessage(
        t("hitl.conflictReconciled", {
          status: statusLabel(error.currentAction.status),
        }),
      );
      return;
    }
    if (error.code === "IDEMPOTENCY_CONFLICT") {
      // Chiave riciclata con un payload diverso: la prossima conferma usa una chiave nuova.
      requestIdsRef.current.forget(actionId);
      setItemErrors((prev) => ({
        ...prev,
        [actionId]: t("hitl.idempotencyConflict"),
      }));
      return;
    }
    setErrorMessage(error.message);
  };

  const handleConfirm = async (action: PendingAction) => {
    setErrorMessage(null);
    clearItemError(action.id);
    setBusyIds((p) => ({ ...p, [action.id]: true }));
    const draft = getDraft(action);
    const requestId = requestIdsRef.current.get(
      action.id,
      payloadSignature(draft),
    );
    try {
      const reqBody: ConfirmActionRequest = { payload: draft, requestId };
      const res = await fetch(`/api/actions/${action.id}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(reqBody),
      });
      if (!res.ok) {
        if (res.status === 401) {
          onUnauthorized?.();
          setErrorMessage(t("chat.sessionExpired"));
          return;
        }
        const error = await readHitlError(res, t("hitl.confirmFailed"));
        if (res.status === 409) {
          reconcileConflict(action.id, error);
          return;
        }
        setErrorMessage(error.message);
        return;
      }
      // Richiesta andata a buon fine: la chiave è consumata.
      requestIdsRef.current.forget(action.id);
      const updated: PendingAction = await res.json();
      onActionResolved(updated);
      onActionsCommitted?.([updated]);
    } catch {
      // La chiave resta: il retry riceverà la risposta salvata se il commit era passato.
      setErrorMessage(t("hitl.confirmNetworkError"));
    } finally {
      setBusyIds((p) => ({ ...p, [action.id]: false }));
    }
  };

  const handleReject = async (action: PendingAction) => {
    setErrorMessage(null);
    clearItemError(action.id);
    setBusyIds((p) => ({ ...p, [action.id]: true }));
    const requestId = requestIdsRef.current.get(
      action.id,
      payloadSignature(action.payload),
    );
    try {
      const res = await fetch(`/api/actions/${action.id}/reject`, {
        method: "POST",
        headers: { "Idempotency-Key": requestId },
        credentials: "include",
      });
      if (!res.ok) {
        if (res.status === 401) {
          onUnauthorized?.();
          setErrorMessage(t("chat.sessionExpired"));
          return;
        }
        const error = await readHitlError(res, t("hitl.rejectFailed"));
        if (res.status === 409) {
          reconcileConflict(action.id, error);
          return;
        }
        setErrorMessage(error.message);
        return;
      }
      requestIdsRef.current.forget(action.id);
      const updated: PendingAction = await res.json();
      onActionResolved(updated);
    } catch {
      setErrorMessage(t("hitl.rejectNetworkError"));
    } finally {
      setBusyIds((p) => ({ ...p, [action.id]: false }));
    }
  };

  const applyBatchPartial = (body: BatchPartialResponse) => {
    const committed: PendingAction[] = [];
    const errors: Record<string, string> = {};
    for (const result of body.results) {
      if (result.ok) {
        committed.push(result.action);
        onActionResolved(result.action);
        continue;
      }
      if (result.currentAction) {
        onActionResolved(result.currentAction);
      }
      errors[result.id] = result.message;
    }
    setItemErrors(errors);
    setErrorMessage(
      t("hitl.partialSummary", {
        ok: body.succeeded,
        failed: body.failed,
      }),
    );
    if (committed.length > 0) onActionsCommitted?.(committed);
  };

  const handleBatchConfirm = async () => {
    setErrorMessage(null);
    setItemErrors({});
    setBatchBusy(true);
    const items = pendingActions.map((a) => ({
      id: a.id,
      payload: getDraft(a),
    }));
    // Una chiave per batch (stabile sui retry finché il batch non cambia)
    const requestId = requestIdsRef.current.get(
      BATCH_REQUEST_KEY,
      payloadSignature(items),
    );
    try {
      const reqBody: BatchConfirmRequest = { items, requestId };
      const res = await fetch("/api/actions/batch-confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(reqBody),
      });
      if (res.status === 207) {
        const partial = (await res.json()) as BatchPartialResponse;
        requestIdsRef.current.forget(BATCH_REQUEST_KEY);
        applyBatchPartial(partial);
        return;
      }
      if (!res.ok) {
        if (res.status === 401) {
          onUnauthorized?.();
          setErrorMessage(t("chat.sessionExpired"));
          return;
        }
        const error = await readHitlError(res, t("hitl.batchConfirmFailed"));
        requestIdsRef.current.forget(BATCH_REQUEST_KEY);
        if (res.status === 409 && error.currentAction) {
          onActionResolved(error.currentAction);
        }
        setErrorMessage(error.message);
        return;
      }
      requestIdsRef.current.forget(BATCH_REQUEST_KEY);
      const updatedList: PendingAction[] = await res.json();
      updatedList.forEach(onActionResolved);
      onActionsCommitted?.(updatedList);
    } catch {
      setErrorMessage(t("hitl.batchConfirmNetworkError"));
    } finally {
      setBatchBusy(false);
    }
  };

  const handleScroll = () => {
    const el = scrollerRef.current;
    if (!el || pendingActions.length <= 1) return;
    const cardWidth = el.firstElementChild?.clientWidth ?? 1;
    const idx = Math.round(el.scrollLeft / (cardWidth + 12));
    setActiveIndex(Math.min(Math.max(idx, 0), pendingActions.length - 1));
  };

  const clampedIndex = Math.min(
    activeIndex,
    Math.max(0, pendingActions.length - 1),
  );

  /**
   * Una card HITL: `pending` interattiva, `expired` grigia e chiusa. Cosa mostrare lo decide
   * `hitlCardPresentation`, non il chiamante: una scaduta non può sembrare confermabile.
   *
   * La card vive dentro la bolla dell'assistente: `BookUpsertBody` & co. mostrerebbero i loro
   * blocchi con i soli `gap` come "box" figli. Qui si neutralizzano gli stili da bolla
   * (`bg-surface`, `rounded-*`, `border-*`, `shadow-*`) che vengono ereditati dal contenitore.
   */
  const renderCard = (
    action: PendingAction,
    presentation: HitlCardPresentation,
  ) => {
    const renderer = renderers[action.actionType];
    const draft = getDraft(action);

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
      "flex w-full shrink-0 snap-start flex-col justify-between overflow-hidden rounded-panel border p-4 shadow-soft",
      // La proposta di pagina non è una scheda dati: contiene un widget, e i widget sono
      // disegnati per la colonna della chat. A 440px le card KPI si sovrappongono e la tabella
      // scorre di lato, quindi questa prende tutta la larghezza.
      action.actionType === PIN_PAGE_ACTION_TYPE ? "sm:w-full" : "sm:w-[440px]",
      presentation.surfaceClassName,
    );

    if (!renderer) {
      return (
        <div key={action.id} className={cn(shell, "text-meta text-muted")}>
          {t("hitl.unsupportedAction", { actionType: action.actionType })}
        </div>
      );
    }

    const CardBody = renderer!.CardBody;
    const isBusy = Boolean(busyIds[action.id]) || batchBusy;
    const itemError = itemErrors[action.id];

    return (
      <div key={action.id} className={shell}>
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
            className={cn(!presentation.editable && "pointer-events-none")}
            aria-disabled={!presentation.editable}
          >
            <CardBody
              action={action}
              draft={draft}
              disabled={isBusy || !presentation.editable}
              onDraftChange={(patch) => patchDraft(action.id, draft, patch)}
            />
          </div>
        </div>

        {presentation.showButtons ? (
          <div className="mt-4 flex items-center gap-2 border-t border-subtle pt-3">
            <Button
              variant="secondary"
              size="sm"
              className="flex-1"
              disabled={isBusy}
              onClick={() => void handleReject(action)}
            >
              {t("hitl.reject")}
            </Button>
            <Button
              variant="primary"
              size="sm"
              className="flex-1"
              disabled={isBusy}
              loading={Boolean(busyIds[action.id])}
              onClick={() => void handleConfirm(action)}
            >
              {busyIds[action.id] ? t("hitl.saving") : t("hitl.confirm")}
            </Button>
          </div>
        ) : (
          presentation.showExpiredBadge && (
            <div className="mt-4 border-t border-subtle pt-3 text-micro text-muted">
              {t("hitl.expiredHint")}
            </div>
          )
        )}

        {itemError && (
          <div className="mt-2 rounded-control border border-danger bg-danger-soft px-2 py-1 text-micro text-danger">
            {itemError}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="mt-3 space-y-2">
      {resolvedActions.length > 0 && (
        <div className="divide-y divide-subtle rounded-card border border-subtle bg-surface">
          {resolvedActions.map((action) => {
            const renderer = renderers[action.actionType];
            if (!renderer) return null;
            const Receipt = renderer.ReceiptRow;
            return (
              <div key={action.id} className="px-3 py-2">
                <Receipt action={action} />
              </div>
            );
          })}
        </div>
      )}

      {expiredActions.length > 0 && (
        <div className="flex flex-col gap-2 [&>div]:w-full [&>div]:sm:w-full">
          {expiredActions.map((action) =>
            renderCard(action, hitlCardPresentation(action.status)),
          )}
        </div>
      )}

      {pendingActions.length > 0 && (
        <div
          className={cn(
            "space-y-2",
            // Una card sola normalmente sta stretta (440px): è una scheda dati. Ma la proposta di
            // pagina contiene **un widget**, e i widget sono disegnati per la colonna della chat:
            // a 440px le card KPI si sovrappongono. Il widget detta la larghezza, non la card.
            pendingActions.length === 1 &&
              (pendingActions[0]?.actionType === PIN_PAGE_ACTION_TYPE
                ? "w-full"
                : "mx-auto max-w-[440px]"),
          )}
        >
          {pendingActions.length > 0 && (
            <div className="flex items-center justify-between px-1 text-meta text-muted">
              <span>{t("hitl.pendingHeader")}</span>
              {pendingActions.length > 1 && (
                <span className="tabular-nums text-secondary">
                  {clampedIndex + 1} / {pendingActions.length}
                </span>
              )}
            </div>
          )}

          <div
            ref={scrollerRef}
            onScroll={handleScroll}
            className={cn(
              "no-scrollbar flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1",
            )}
          >
            {pendingActions.map((action) =>
              renderCard(action, hitlCardPresentation(action.status)),
            )}
          </div>

          {errorMessage && (
            <div className="rounded-control border border-danger bg-danger-soft px-3 py-2 text-meta text-danger">
              {errorMessage}
            </div>
          )}

          {pendingActions.length > 1 && (
            <Button
              variant="secondary"
              size="md"
              fullWidth
              loading={batchBusy}
              disabled={batchBusy}
              onClick={() => void handleBatchConfirm()}
            >
              {batchBusy
                ? t("hitl.batchConfirming")
                : t("hitl.batchConfirm", { count: pendingActions.length })}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
