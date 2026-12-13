import { useCallback, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BarChart2, History, Play, Utensils } from "lucide-react";
import type { WorkoutDto } from "@fuegolab/shared/fitness";
import {
  invalidateApp,
  invalidateDomain,
  useCurrentUserId,
  volatileQueryOptions,
} from "@/core/data";
import { t } from "@/core/i18n/strings.it";
import { AppWorkspace } from "@/core/layout/AppWorkspace";
import type { AppWorkspaceTab } from "@/core/layout/AppWorkspace";
import { DietDashboardView } from "./components/DietDashboardView";
import { LiveWorkoutView } from "./components/LiveWorkoutView";
import { MetricsView } from "./components/MetricsView";
import { WorkoutHistoryView } from "./components/WorkoutHistoryView";
import { fetchActiveWorkout, useFitnessKeys } from "./fitnessApi";
import { fitnessHitlRenderers } from "./hitl/fitnessHitlRenderers";
import { fitnessManifest } from "./manifest";

type DomainTab = "live" | "diet" | "history" | "metrics";

/**
 * Fitness sulla cornice comune: la vista laterale (Allenamento · Dieta · Storico ·
 * Metriche) è un pannello del core, quindi eredita trascinamento, `Espandi`/`F`,
 * tutto schermo, due colonne su tablet e pagine esclusive su telefono — le stesse
 * cose di Libri, senza riscriverle.
 */
export default function FitnessApp() {
  const queryClient = useQueryClient();
  const userId = useCurrentUserId();
  const keys = useFitnessKeys();
  const [activeTab, setActiveTab] = useState<DomainTab>("live");
  const [draft, setDraft] = useState<{
    text: string;
    agentId: string;
    nonce: number;
  } | null>(null);

  const { data: activeWorkout } = useQuery<WorkoutDto | null>({
    queryKey: keys.activeWorkout,
    queryFn: fetchActiveWorkout,
    ...volatileQueryOptions,
  });
  const hasActiveWorkout = Boolean(activeWorkout);

  /**
   * Dopo una conferma HITL c'è **una** chiamata: l'invalidazione condivisa (libri,
   * artefatti, chat) più il dominio del fitness, che è nostro. Prima erano quattro
   * `invalidateQueries` copiati a mano in ogni vista.
   */
  const handleActionsCommitted = useCallback(() => {
    void invalidateApp(queryClient, { userId, appId: fitnessManifest.id });
    void invalidateDomain(queryClient, keys.root);
  }, [queryClient, userId, keys.root]);

  const openChatDraft = useCallback(
    (text: string, agentId: "gym-coach" | "dietitian") => {
      setDraft({ text, agentId, nonce: Date.now() });
    },
    [],
  );

  const tabs = useMemo<AppWorkspaceTab[]>(
    () => [
      {
        id: "live",
        label: hasActiveWorkout
          ? t("fitness.tabLiveActive")
          : t("fitness.tabLive"),
        icon: <Play className="h-3.5 w-3.5 fill-current" />,
      },
      {
        id: "diet",
        label: t("fitness.tabDiet"),
        icon: <Utensils className="h-3.5 w-3.5" />,
      },
      {
        id: "history",
        label: t("fitness.tabHistory"),
        icon: <History className="h-3.5 w-3.5" />,
      },
      {
        id: "metrics",
        label: t("fitness.tabMetrics"),
        icon: <BarChart2 className="h-3.5 w-3.5" />,
      },
    ],
    [hasActiveWorkout],
  );

  return (
    <AppWorkspace
      manifest={fitnessManifest}
      hitlRenderers={fitnessHitlRenderers}
      pendingDraft={draft ? { ...draft, forceNewChat: true } : undefined}
      onActionsCommitted={handleActionsCommitted}
      panel={{
        label: t("fitness.panelLabel"),
        tabs,
        activeTab,
        onSelectTab: (id) => setActiveTab(id as DomainTab),
        content: (
          <div className="min-h-0 h-full">
            {activeTab === "live" && <LiveWorkoutView />}
            {activeTab === "diet" && (
              <DietDashboardView onOpenChatDraft={openChatDraft} />
            )}
            {activeTab === "history" && (
              <WorkoutHistoryView onOpenLive={() => setActiveTab("live")} />
            )}
            {activeTab === "metrics" && (
              <MetricsView onOpenChatDraft={openChatDraft} />
            )}
          </div>
        ),
      }}
    />
  );
}
