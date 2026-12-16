import { useCallback, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { invalidateApp, useCurrentUserId } from "@/core/data";
import { t } from "@/core/i18n/strings.it";
import { QueryRetryState } from "@/core/ui";
import { Skeleton } from "@/core/ui/shadcn/skeleton";
import { LauncherHitlSection } from "./LauncherHitlSection";
import { LauncherRoutinesSection } from "./LauncherRoutinesSection";
import { launcherHitlRenderers } from "./hitlRenderers";
import { useInbox } from "./useInbox";

/**
 * L'inbox del launcher (ticket 168): azioni HITL in attesa di tutte le app e ultimi run di
 * routine, da `GET /api/inbox` in un giro solo.
 *
 * Qui vive solo il cablaggio con il mondo (rete, cache, navigazione): le due sezioni
 * ricevono dati e callback. Dopo una conferma si invalidano le cache dell'app come fa la
 * chat (`invalidateApp`), così entrando nell'app il widget e la cronologia sono già freschi
 * e il turno che riprende non trova una schermata vecchia.
 */
export function LauncherInbox() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const userId = useCurrentUserId();
  const renderers = useMemo(() => launcherHitlRenderers(), []);
  const {
    data,
    error,
    loadingMore,
    hasMoreHitl,
    hasMoreRuns,
    reload,
    loadMore,
    removeHitl,
  } = useInbox();

  const handleCommitted = useCallback(
    (appId: string) => {
      void invalidateApp(queryClient, { userId, appId });
    },
    [queryClient, userId],
  );

  if (data === null) {
    if (error) {
      return (
        <QueryRetryState message={t("launcher.inboxLoadError")} onRetry={reload} />
      );
    }
    return (
      <div aria-busy="true" className="space-y-3">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <LauncherHitlSection
        items={data.hitl}
        total={data.counts.hitl}
        renderers={renderers}
        hasMore={hasMoreHitl}
        loadingMore={loadingMore}
        onLoadMore={loadMore}
        onResolved={removeHitl}
        onCommitted={handleCommitted}
        onRefresh={reload}
        onUnauthorized={() => navigate("/login")}
      />
      <LauncherRoutinesSection
        runs={data.routineRuns}
        hasMore={hasMoreRuns}
        loadingMore={loadingMore}
        onLoadMore={loadMore}
      />
    </div>
  );
}
