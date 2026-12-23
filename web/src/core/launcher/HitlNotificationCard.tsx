import { useRef, useState } from "react";
import type { InboxHitlItem } from "@fuegolab/shared/inbox";
import { HitlCard, statusLabel } from "@/core/hitl/HitlCard";
import { HitlRequestIdStore, payloadSignature } from "@/core/hitl/requestId";
import {
  confirmHitlAction,
  rejectHitlAction,
  type HitlErrorInfo,
} from "@/core/hitl/requests";
import type { HitlRendererEntry } from "@/core/hitl/types";
import { t } from "@/core/i18n/strings.it";
import { Button, useToast } from "@/core/ui";
import { appAgentLabel } from "./inboxLabels";

/**
 * La card HITL **dentro il popup delle notifiche** (D5, D12, T11): stessa card del plugin
 * (`HitlCard`, lo stesso renderer della chat) e stesse rotte di conferma/scarto. È l'unica
 * eccezione alla regola «niente card» nell'inbox (D5).
 *
 * Non si avvolge `HitlCard` dentro `ActionCard` perché `ActionCard` è un `<button>` e
 * annidare i bottoni Conferma/Scarta al suo interno produrrebbe HTML invalido.
 *
 * Un `409` qui è normale più che in chat: nel frattempo l'azione può essere stata risolta
 * da un altro dispositivo. Si mostra il motivo nel toast e la notifica si rilegge.
 */
export interface HitlNotificationCardProps {
  item: InboxHitlItem;
  renderers: Record<string, HitlRendererEntry<any>>;
  /** L'azione è risolta: la notifica si segna letta e la card esce. */
  onResolved: (id: string) => void;
  /** Dopo una conferma le cache dell'app (chat, widget, dominio) sono vecchie. */
  onCommitted: (appId: string) => void;
  /** Stato incerto dopo un conflitto: si rilegge la notifica. */
  onRefresh: () => void;
  onUnauthorized: () => void;
  onOpenChat?: () => void;
}

export function HitlNotificationCard({
  item,
  renderers,
  onResolved,
  onCommitted,
  onRefresh,
  onUnauthorized,
  onOpenChat,
}: HitlNotificationCardProps) {
  const { showToast } = useToast();
  const requestIdsRef = useRef(new HitlRequestIdStore());
  const [draft, setDraft] = useState<unknown>(item.payload);
  const [busy, setBusy] = useState(false);

  const patchDraft = (current: unknown, patch: Partial<unknown>) => {
    const baseObj = typeof current === "object" && current !== null ? current : {};
    const patchObj = typeof patch === "object" && patch !== null ? patch : {};
    setDraft({ ...baseObj, ...patchObj });
  };

  /** `409`: il server sa già com'è finita. Toast con il motivo e notifica riletta. */
  const reconcile = (error: HitlErrorInfo) => {
    requestIdsRef.current.forget(item.id);
    if (error.code === "IDEMPOTENCY_CONFLICT") {
      showToast(t("hitl.idempotencyConflict"), "error");
    } else if (error.currentAction) {
      showToast(
        t("hitl.conflictReconciled", {
          status: statusLabel(error.currentAction.status),
        }),
        "error",
      );
      if (error.currentAction.status !== "pending") onResolved(item.id);
    } else {
      showToast(error.message, "error");
    }
    onRefresh();
  };

  const handleConfirm = async (patch?: Record<string, unknown>) => {
    setBusy(true);
    const merged =
      patch && typeof draft === "object" && draft !== null && !Array.isArray(draft)
        ? { ...(draft as Record<string, unknown>), ...patch }
        : (patch ?? draft);
    const requestId = requestIdsRef.current.get(item.id, payloadSignature(merged));
    try {
      const outcome = await confirmHitlAction({
        actionId: item.id,
        payload: merged,
        requestId,
      });
      if (outcome.kind === "ok") {
        requestIdsRef.current.forget(item.id);
        onResolved(item.id);
        onCommitted(item.appId);
        showToast(t("launcher.inboxHitlConfirmed"), "success");
        return;
      }
      if (outcome.kind === "unauthorized") {
        onUnauthorized();
        return;
      }
      if (outcome.kind === "conflict") {
        reconcile(outcome.error);
        return;
      }
      if (outcome.kind === "network") {
        showToast(t("hitl.confirmNetworkError"), "error");
        return;
      }
      showToast(outcome.error.message, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleReject = async () => {
    setBusy(true);
    const requestId = requestIdsRef.current.get(
      item.id,
      payloadSignature(item.payload),
    );
    try {
      const outcome = await rejectHitlAction({ actionId: item.id, requestId });
      if (outcome.kind === "ok") {
        requestIdsRef.current.forget(item.id);
        onResolved(item.id);
        showToast(t("launcher.inboxHitlRejected"), "success");
        return;
      }
      if (outcome.kind === "unauthorized") {
        onUnauthorized();
        return;
      }
      if (outcome.kind === "conflict") {
        reconcile(outcome.error);
        return;
      }
      if (outcome.kind === "network") {
        showToast(t("hitl.rejectNetworkError"), "error");
        return;
      }
      showToast(outcome.error.message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-meta text-secondary">
          {appAgentLabel(item.appId, item.agentId)}
        </span>
        {onOpenChat ? (
          <Button
            variant="ghost"
            size="sm"
            className="min-h-11 shrink-0"
            onClick={onOpenChat}
          >
            {t("launcher.inboxHitlOpenChat")}
          </Button>
        ) : null}
      </div>
      <HitlCard
        variant="full"
        action={item}
        renderer={renderers[item.actionType]}
        draft={draft}
        onDraftChange={(patch) => patchDraft(draft, patch)}
        busy={busy}
        confirming={busy}
        onConfirm={(patch) => void handleConfirm(patch)}
        onReject={() => void handleReject()}
      />
    </div>
  );
}
