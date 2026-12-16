import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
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
import { Button, Chip, useToast } from "@/core/ui";
import { appAgentLabel, chatPathFor } from "./inboxLabels";

/**
 * Le azioni in attesa, di **tutte** le app, nel launcher (ticket 168).
 *
 * La card è quella della chat (`HitlCard`, stesso renderer del plugin): qui cambia solo il
 * contenitore — una colonna a tutta larghezza invece dello scorrimento orizzontale — e i
 * pulsanti chiamano le stesse rotte (`confirm`/`reject`). Quando l'azione si risolve esce
 * dall'inbox: il turno riprende come sempre, non c'è un secondo stato da riconciliare.
 *
 * Un conflitto (`409`) è normale qui più che in chat: l'inbox aggrega tutte le app e nel
 * frattempo l'azione può essere stata risolta da un altro dispositivo. Si mostra il motivo
 * nel toast e si rilegge l'inbox dal server.
 */
export interface LauncherHitlSectionProps {
  items: InboxHitlItem[];
  /** Totale delle azioni in attesa dell'utente: è il numero del badge, non `items.length`. */
  total: number;
  renderers: Record<string, HitlRendererEntry<any>>;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  /** L'azione è risolta: sparisce dall'inbox. */
  onResolved: (id: string) => void;
  /** Dopo una conferma le cache dell'app (chat, widget, dominio) sono vecchie. */
  onCommitted: (appId: string) => void;
  /** Stato incerto dopo un conflitto: si rilegge l'inbox. */
  onRefresh: () => void;
  onUnauthorized: () => void;
}

export function LauncherHitlSection({
  items,
  total,
  renderers,
  hasMore,
  loadingMore,
  onLoadMore,
  onResolved,
  onCommitted,
  onRefresh,
  onUnauthorized,
}: LauncherHitlSectionProps) {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const requestIdsRef = useRef(new HitlRequestIdStore());
  const [drafts, setDrafts] = useState<Record<string, unknown>>({});
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({});

  const getDraft = (item: InboxHitlItem): unknown =>
    item.id in drafts ? drafts[item.id] : item.payload;

  const patchDraft = (id: string, current: unknown, patch: Partial<unknown>) => {
    setDrafts((previous) => {
      const base = id in previous ? previous[id] : current;
      const baseObj = typeof base === "object" && base !== null ? base : {};
      const patchObj = typeof patch === "object" && patch !== null ? patch : {};
      return { ...previous, [id]: { ...baseObj, ...patchObj } };
    });
  };

  /** `409`: il server sa già com'è finita. Toast con il motivo e inbox riletta. */
  const reconcile = (item: InboxHitlItem, error: HitlErrorInfo) => {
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

  const handleConfirm = async (item: InboxHitlItem) => {
    setBusyIds((previous) => ({ ...previous, [item.id]: true }));
    const draft = getDraft(item);
    const requestId = requestIdsRef.current.get(item.id, payloadSignature(draft));
    try {
      const outcome = await confirmHitlAction({
        actionId: item.id,
        payload: draft,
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
        reconcile(item, outcome.error);
        return;
      }
      if (outcome.kind === "network") {
        // La chiave resta: il retry riceverà la risposta salvata se il commit era passato.
        showToast(t("hitl.confirmNetworkError"), "error");
        return;
      }
      showToast(outcome.error.message, "error");
    } finally {
      setBusyIds((previous) => ({ ...previous, [item.id]: false }));
    }
  };

  const handleReject = async (item: InboxHitlItem) => {
    setBusyIds((previous) => ({ ...previous, [item.id]: true }));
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
        reconcile(item, outcome.error);
        return;
      }
      if (outcome.kind === "network") {
        showToast(t("hitl.rejectNetworkError"), "error");
        return;
      }
      showToast(outcome.error.message, "error");
    } finally {
      setBusyIds((previous) => ({ ...previous, [item.id]: false }));
    }
  };

  return (
    <section aria-label={t("launcher.inboxHitlTitle")} className="min-w-0">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-meta font-medium uppercase tracking-wider text-muted">
          {t("launcher.inboxHitlTitle")}
        </h2>
        {/* Il numero è il totale dell'inbox, lo stesso che fa il pallino della sidebar
            in ogni chat: somma dei `pendingCount`, quindi non possono divergere. */}
        <Chip size="sm" className="tabular-nums">
          {total}
        </Chip>
      </div>

      {items.length === 0 ? (
        <p className="rounded-card bg-surface px-4 py-6 text-center text-meta text-secondary shadow-soft">
          {t("launcher.inboxHitlEmpty")}
        </p>
      ) : (
        <ul className="space-y-4">
          {items.map((item) => {
            const draft = getDraft(item);
            return (
              <li key={item.id} className="min-w-0">
                <div className="mb-2 flex items-center justify-between gap-2">
                  {/* Solo app · agente: a 390 px il resto (data e ora) andrebbe troncato, e
                      per un'azione in attesa la data non dice niente che la card non dica. */}
                  <span className="min-w-0 truncate text-meta text-secondary">
                    {appAgentLabel(item.appId, item.agentId)}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="shrink-0"
                    onClick={() => navigate(chatPathFor(item.appId, item.chatId))}
                  >
                    {t("launcher.inboxHitlOpenChat")}
                  </Button>
                </div>
                <HitlCard
                  variant="full"
                  action={item}
                  renderer={renderers[item.actionType]}
                  draft={draft}
                  onDraftChange={(patch) => patchDraft(item.id, draft, patch)}
                  busy={Boolean(busyIds[item.id])}
                  confirming={Boolean(busyIds[item.id])}
                  onConfirm={() => void handleConfirm(item)}
                  onReject={() => void handleReject(item)}
                />
              </li>
            );
          })}
        </ul>
      )}

      {hasMore && (
        <Button
          variant="secondary"
          size="sm"
          fullWidth
          className="mt-3"
          loading={loadingMore}
          disabled={loadingMore}
          onClick={onLoadMore}
        >
          {t("launcher.inboxShowMore")}
        </Button>
      )}
    </section>
  );
}
