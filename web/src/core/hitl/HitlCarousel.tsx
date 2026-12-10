import { useMemo, useRef, useState } from "react";
import type {
  BatchConfirmRequest,
  ConfirmActionRequest,
  HitlErrorResponse,
  PendingAction,
} from "@personal-os/shared/hitl";
import { t } from "@/core/i18n/strings.it";
import { Button, cn } from "@/core/ui";
import type { HitlRendererEntry } from "./types";

export interface HitlCarouselProps {
  actions: PendingAction[];
  renderers: Record<string, HitlRendererEntry<any>>;
  onActionResolved: (updated: PendingAction) => void;
  onActionsCommitted?: (committed: PendingAction[]) => void;
  onUnauthorized?: () => void;
}

async function readHitlError(
  res: Response,
  fallback: string,
): Promise<string> {
  if (res.status === 401) {
    return t("chat.sessionExpired");
  }
  try {
    const body = (await res.json()) as Partial<HitlErrorResponse>;
    if (body.reason) return body.reason;
    if (body.message) return body.message;
  } catch {
    // ignore non-JSON errors
  }
  return `${fallback} (${res.status})`;
}

export function HitlCarousel({
  actions,
  renderers,
  onActionResolved,
  onActionsCommitted,
  onUnauthorized,
}: HitlCarouselProps) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({});
  const [batchBusy, setBatchBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, unknown>>({});

  const pendingActions = useMemo(
    () => actions.filter((a) => a.status === "pending"),
    [actions],
  );

  const resolvedActions = useMemo(
    () => actions.filter((a) => a.status !== "pending"),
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
      const base =
        id in prev
          ? prev[id]
          : current;
      const baseObj =
        typeof base === "object" && base !== null ? base : {};
      const patchObj =
        typeof patch === "object" && patch !== null ? patch : {};
      return {
        ...prev,
        [id]: { ...baseObj, ...patchObj },
      };
    });
  };

  const handleConfirm = async (action: PendingAction) => {
    setErrorMessage(null);
    setBusyIds((p) => ({ ...p, [action.id]: true }));
    try {
      const reqBody: ConfirmActionRequest = { payload: getDraft(action) };
      const res = await fetch(`/api/actions/${action.id}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(reqBody),
      });
      if (!res.ok) {
        if (res.status === 401) onUnauthorized?.();
        setErrorMessage(await readHitlError(res, t("hitl.confirmFailed")));
        return;
      }
      const updated: PendingAction = await res.json();
      onActionResolved(updated);
      onActionsCommitted?.([updated]);
    } catch {
      setErrorMessage(t("hitl.confirmNetworkError"));
    } finally {
      setBusyIds((p) => ({ ...p, [action.id]: false }));
    }
  };

  const handleReject = async (action: PendingAction) => {
    setErrorMessage(null);
    setBusyIds((p) => ({ ...p, [action.id]: true }));
    try {
      const res = await fetch(`/api/actions/${action.id}/reject`, {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) {
        if (res.status === 401) onUnauthorized?.();
        setErrorMessage(await readHitlError(res, t("hitl.rejectFailed")));
        return;
      }
      const updated: PendingAction = await res.json();
      onActionResolved(updated);
    } catch {
      setErrorMessage(t("hitl.rejectNetworkError"));
    } finally {
      setBusyIds((p) => ({ ...p, [action.id]: false }));
    }
  };

  const handleBatchConfirm = async () => {
    setErrorMessage(null);
    setBatchBusy(true);
    try {
      const reqBody: BatchConfirmRequest = {
        items: pendingActions.map((a) => ({ id: a.id, payload: getDraft(a) })),
      };
      const res = await fetch("/api/actions/batch-confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(reqBody),
      });
      if (!res.ok) {
        if (res.status === 401) onUnauthorized?.();
        setErrorMessage(await readHitlError(res, t("hitl.batchConfirmFailed")));
        return;
      }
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

  return (
    <div className="mt-3 space-y-2">
      {resolvedActions.length > 0 && (
        <div className="divide-y divide-subtle rounded-lg border border-subtle bg-surface">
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

      {pendingActions.length > 0 && (
        <div className="space-y-2">
          {pendingActions.length > 1 && (
            <div className="flex items-center justify-between px-1 text-xs text-muted">
              <span>{t("hitl.pendingHeader")}</span>
              <span className="tabular-nums text-secondary">
                {clampedIndex + 1} / {pendingActions.length}
              </span>
            </div>
          )}

          <div
            ref={scrollerRef}
            onScroll={handleScroll}
            className="no-scrollbar flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1"
          >
            {pendingActions.map((action) => {
              const renderer = renderers[action.actionType];
              if (!renderer) {
                return (
                  <div
                    key={action.id}
                    className="w-[86%] shrink-0 snap-start rounded-xl border border-subtle bg-surface p-3.5 text-xs text-muted sm:w-[340px]"
                  >
                    {t("hitl.unsupportedAction", {
                      actionType: action.actionType,
                    })}
                  </div>
                );
              }

              const draft = getDraft(action);
              const header = renderer.getHeader(draft);
              const CardBody = renderer.CardBody;
              const isBusy = Boolean(busyIds[action.id]) || batchBusy;

              const badgeTone =
                header.tone === "danger"
                  ? "bg-danger-soft text-danger"
                  : header.tone === "accent"
                    ? "bg-accent-soft text-accent"
                    : "bg-elevated text-secondary";

              return (
                <div
                  key={action.id}
                  className="flex w-[86%] shrink-0 snap-start flex-col justify-between rounded-xl border border-strong bg-surface p-3.5 sm:w-[340px]"
                >
                  <div>
                    <div className="mb-3 flex items-center justify-between">
                      <span
                        className={cn(
                          "rounded-md px-2 py-0.5 text-xs font-medium",
                          badgeTone,
                        )}
                      >
                        {header.label}
                      </span>
                    </div>

                    <CardBody
                      action={action}
                      draft={draft}
                      disabled={isBusy}
                      onDraftChange={(patch) =>
                        patchDraft(action.id, draft, patch)
                      }
                    />
                  </div>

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
                      {busyIds[action.id]
                        ? t("hitl.saving")
                        : t("hitl.confirm")}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>

          {errorMessage && (
            <div className="rounded-lg border border-danger bg-danger-soft px-3 py-2 text-xs text-danger">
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
