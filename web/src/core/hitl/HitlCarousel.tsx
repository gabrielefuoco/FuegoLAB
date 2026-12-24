import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type {
  BatchConfirmRequest,
  BatchPartialResponse,
  PendingAction,
} from "@fuegolab/shared/hitl";
import { t } from "@/core/i18n/strings.it";
import { Button, ErrorBanner, cn } from "@/core/ui";
import {
  clearHitlDraft,
  getHitlDraftOrFallback,
  getHitlDraftsVersion,
  patchHitlDraft,
  subscribeHitlDrafts,
} from "./drafts";
import { HitlCard, statusLabel } from "./HitlCard";
import { HitlRequestIdStore, payloadSignature } from "./requestId";
import {
  confirmHitlAction,
  readHitlError,
  rejectHitlAction,
  type HitlErrorInfo,
} from "./requests";
import type { HitlRendererEntry } from "./types";

export interface HitlCarouselProps {
  actions: PendingAction[];
  renderers: Record<string, HitlRendererEntry<any>>;
  onActionResolved: (updated: PendingAction) => void;
  onActionsCommitted?: (committed: PendingAction[]) => void;
  onUnauthorized?: () => void;
  /** Disabilita l'interazione (es. mentre il turno è ancora in streaming). */
  disabled?: boolean;
}

const BATCH_REQUEST_KEY = "__batch__";

export function HitlCarousel({
  actions,
  renderers,
  onActionResolved,
  onActionsCommitted,
  onUnauthorized,
  disabled = false,
}: HitlCarouselProps) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const requestIdsRef = useRef(new HitlRequestIdStore());
  const [activeIndex, setActiveIndex] = useState(0);
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({});
  const [batchBusy, setBatchBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [itemErrors, setItemErrors] = useState<Record<string, string>>({});
  // I draft vivono nello store modulo `drafts.ts` per sopravvivere al remount
  // (es. passaggio dal bollo di streaming al messaggio storico).
  useSyncExternalStore(
    subscribeHitlDrafts,
    getHitlDraftsVersion,
    getHitlDraftsVersion,
  );

  useEffect(() => {
    for (const action of actions) {
      if (action.status !== "pending") {
        clearHitlDraft(action.id);
      }
    }
  }, [actions]);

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
    getHitlDraftOrFallback(action);

  const patchDraft = (
    id: string,
    current: unknown,
    patch: Partial<unknown>,
  ) => {
    patchHitlDraft(id, current, patch);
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
      if (error.currentAction.status !== "pending") {
        clearHitlDraft(actionId);
      }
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

  const handleConfirm = async (
    action: PendingAction,
    patch?: Record<string, unknown>,
  ) => {
    setErrorMessage(null);
    clearItemError(action.id);
    setBusyIds((p) => ({ ...p, [action.id]: true }));
    const base = getDraft(action);
    // Il corpo di un modulo (ticket 228) conferma con i suoi valori: il patch si fonde
    // sopra il payload corrente, come se la persona avesse modificato i campi della card.
    const draft =
      patch && typeof base === "object" && base !== null && !Array.isArray(base)
        ? { ...(base as Record<string, unknown>), ...patch }
        : base;
    const requestId = requestIdsRef.current.get(
      action.id,
      payloadSignature(draft),
    );
    try {
      const outcome = await confirmHitlAction({
        actionId: action.id,
        payload: draft,
        requestId,
      });
      if (outcome.kind === "ok") {
        // Richiesta andata a buon fine: la chiave è consumata e il draft non serve più.
        requestIdsRef.current.forget(action.id);
        clearHitlDraft(action.id);
        onActionResolved(outcome.action);
        onActionsCommitted?.([outcome.action]);
        return;
      }
      if (outcome.kind === "unauthorized") {
        onUnauthorized?.();
        setErrorMessage(t("chat.sessionExpired"));
        return;
      }
      if (outcome.kind === "conflict") {
        reconcileConflict(action.id, outcome.error);
        return;
      }
      if (outcome.kind === "network") {
        // La chiave resta: il retry riceverà la risposta salvata se il commit era passato.
        setErrorMessage(t("hitl.confirmNetworkError"));
        return;
      }
      setErrorMessage(outcome.error.message);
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
      const outcome = await rejectHitlAction({ actionId: action.id, requestId });
      if (outcome.kind === "ok") {
        requestIdsRef.current.forget(action.id);
        clearHitlDraft(action.id);
        onActionResolved(outcome.action);
        return;
      }
      if (outcome.kind === "unauthorized") {
        onUnauthorized?.();
        setErrorMessage(t("chat.sessionExpired"));
        return;
      }
      if (outcome.kind === "conflict") {
        reconcileConflict(action.id, outcome.error);
        return;
      }
      if (outcome.kind === "network") {
        setErrorMessage(t("hitl.rejectNetworkError"));
        return;
      }
      setErrorMessage(outcome.error.message);
    } finally {
      setBusyIds((p) => ({ ...p, [action.id]: false }));
    }
  };

  const applyBatchPartial = (body: BatchPartialResponse) => {
    const committed: PendingAction[] = [];
    const errors: Record<string, string> = {};
    for (const result of body.results) {
      if (result.ok) {
        clearHitlDraft(result.action.id);
        committed.push(result.action);
        onActionResolved(result.action);
        continue;
      }
      if (result.currentAction) {
        if (result.currentAction.status !== "pending") {
          clearHitlDraft(result.currentAction.id);
        }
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
          if (error.currentAction.status !== "pending") {
            clearHitlDraft(error.currentAction.id);
          }
          onActionResolved(error.currentAction);
        }
        setErrorMessage(error.message);
        return;
      }
      requestIdsRef.current.forget(BATCH_REQUEST_KEY);
      const updatedList: PendingAction[] = await res.json();
      updatedList.forEach((action) => {
        clearHitlDraft(action.id);
        onActionResolved(action);
      });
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
   * La card è quella condivisa (`HitlCard`): stesso corpo del plugin, stessi pulsanti, stessa
   * presentazione. Qui resta solo il montaggio nel carosello dello scorrimento orizzontale.
   */
  const renderCard = (action: PendingAction, variant: "chat" | "full" = "chat") => {
    const draft = getDraft(action);
    const isBusy = Boolean(busyIds[action.id]) || batchBusy || disabled;
    return (
      <HitlCard
        key={action.id}
        action={action}
        renderer={renderers[action.actionType]}
        draft={draft}
        onDraftChange={(patch) => patchDraft(action.id, draft, patch)}
        busy={isBusy}
        confirming={Boolean(busyIds[action.id])}
        error={itemErrors[action.id]}
        variant={variant}
        onConfirm={(patch) => void handleConfirm(action, patch)}
        onReject={() => void handleReject(action)}
      />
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
        <div className="flex flex-col gap-2">
          {expiredActions.map((action) => renderCard(action, "full"))}
        </div>
      )}

      {pendingActions.length > 0 && (
        <div
          className={cn(
            "space-y-2",
            // Una card sola sta stretta (440px) sul medesimo asse sinistro della bolla.
            pendingActions.length === 1 && "max-w-[440px]",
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
              renderCard(action),
            )}
          </div>

          {errorMessage && <ErrorBanner message={errorMessage} />}

          {pendingActions.length > 1 && (
            <Button
              variant="secondary"
              size="md"
              fullWidth
              loading={batchBusy}
              disabled={batchBusy || disabled}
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
