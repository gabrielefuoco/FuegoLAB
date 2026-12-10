import { useCallback, useState, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BarChart2,
  History,
  MessageSquare,
  Play,
  Utensils,
} from "lucide-react";
import type { WorkoutDto } from "@personal-os/shared/fitness";
import { ChatWorkspace } from "@/core/chat/ChatWorkspace";
import type { ChatHeaderControls, ChatWorkspaceProps } from "@/core/chat/types";
import { t } from "@/core/i18n/strings.it";
import { AppHeader } from "@/core/layout";
import { BottomTab, cn } from "@/core/ui";
import { DietDashboardView } from "./components/DietDashboardView";
import { LiveWorkoutView } from "./components/LiveWorkoutView";
import { MetricsView } from "./components/MetricsView";
import { WorkoutHistoryView } from "./components/WorkoutHistoryView";
import { fetchActiveWorkout, FITNESS_QUERY_KEYS } from "./fitnessApi";
import { fitnessHitlRenderers } from "./hitl/fitnessHitlRenderers";
import { fitnessManifest } from "./manifest";

type MobileTab = "chat" | "diet" | "live" | "history" | "metrics";
type DomainTab = Exclude<MobileTab, "chat">;

export default function FitnessApp() {
  const queryClient = useQueryClient();
  const [mobileTab, setMobileTab] = useState<MobileTab>("chat");
  const [domainTab, setDomainTab] = useState<DomainTab>("live");
  const [chatDraft, setChatDraft] =
    useState<ChatWorkspaceProps["pendingDraft"]>();

  const { data: activeWorkout } = useQuery<WorkoutDto | null>({
    queryKey: FITNESS_QUERY_KEYS.activeWorkout,
    queryFn: fetchActiveWorkout,
  });

  const handleSelectDomainTab = useCallback((tab: DomainTab) => {
    setDomainTab(tab);
    setMobileTab(tab);
  }, []);

  const handleActionsCommitted = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: FITNESS_QUERY_KEYS.all });
  }, [queryClient]);

  const handleOpenChatDraft = useCallback(
    (text: string, agentId: "gym-coach" | "dietitian") => {
      setChatDraft({
        text,
        agentId,
        forceNewChat: true,
        nonce: Date.now(),
      });
      setMobileTab("chat");
    },
    [],
  );

  const hasActiveWorkout = Boolean(activeWorkout);
  const chatControls = useRef<ChatHeaderControls | null>(null);

  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <AppHeader
        title={t("fitness.appName")}
        subtitle={t("fitness.appTagline")}
        agentBadge={fitnessManifest.agents[0]?.name}
        onHistory={() => chatControls.current?.openHistory()}
        onNewChat={() => chatControls.current?.newChat()}
      />
      {/* Desktop: Split View 45% Chat / 55% Modulo | Mobile: Tab singola attiva */}
      <div className="flex min-h-0 flex-1">
        <section
          className={cn(
            "min-h-0 flex-1 lg:flex-[0.45] lg:border-r lg:border-subtle",
            mobileTab !== "chat" && "hidden lg:flex lg:flex-col",
          )}
        >
          <ChatWorkspace
            appId={fitnessManifest.id}
            agents={fitnessManifest.agents}
            hitlRenderers={fitnessHitlRenderers}
            pendingDraft={chatDraft}
            onActionsCommitted={handleActionsCommitted}
            headerless
            controlsRef={chatControls}
          />
        </section>

        <section
          className={cn(
            "min-h-0 flex-1 lg:flex-[0.55]",
            mobileTab === "chat"
              ? "hidden lg:flex lg:flex-col"
              : "flex flex-col",
          )}
        >
          {/* Selettore vista dominio su desktop (nascosto su mobile dove c'è la barra a 5 slot) */}
          <nav
            aria-label={t("fitness.viewsAria")}
            className="hidden h-13 shrink-0 items-center gap-1 border-b border-subtle bg-surface px-3 lg:flex"
          >
            <button
              type="button"
              onClick={() => handleSelectDomainTab("live")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors",
                domainTab === "live"
                  ? "bg-accent text-accent-fg"
                  : "bg-accent-soft text-accent hover:opacity-90",
              )}
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>
                {hasActiveWorkout
                  ? t("fitness.tabLiveActive")
                  : t("fitness.tabLive")}
              </span>
            </button>

            <button
              type="button"
              onClick={() => handleSelectDomainTab("diet")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
                domainTab === "diet"
                  ? "bg-elevated text-primary"
                  : "text-secondary hover:text-primary",
              )}
            >
              <Utensils className="h-3.5 w-3.5" />
              <span>{t("fitness.tabDiet")}</span>
            </button>

            <button
              type="button"
              onClick={() => handleSelectDomainTab("history")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
                domainTab === "history"
                  ? "bg-elevated text-primary"
                  : "text-secondary hover:text-primary",
              )}
            >
              <History className="h-3.5 w-3.5" />
              <span>{t("fitness.tabHistory")}</span>
            </button>

            <button
              type="button"
              onClick={() => handleSelectDomainTab("metrics")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
                domainTab === "metrics"
                  ? "bg-elevated text-primary"
                  : "text-secondary hover:text-primary",
              )}
            >
              <BarChart2 className="h-3.5 w-3.5" />
              <span>{t("fitness.tabMetrics")}</span>
            </button>
          </nav>

          <div className="min-h-0 flex-1">
            {domainTab === "live" && <LiveWorkoutView />}
            {domainTab === "diet" && (
              <DietDashboardView onOpenChatDraft={handleOpenChatDraft} />
            )}
            {domainTab === "history" && (
              <WorkoutHistoryView
                onOpenLive={() => handleSelectDomainTab("live")}
              />
            )}
            {domainTab === "metrics" && (
              <MetricsView onOpenChatDraft={handleOpenChatDraft} />
            )}
          </div>
        </section>
      </div>

      {/* Bottom bar mobile a 5 slot: Chat · Dieta · [▶ Play] · Storico · Metriche */}
      <nav
        aria-label={t("fitness.navAria")}
        className="flex shrink-0 items-center border-t border-subtle bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        <BottomTab
          active={mobileTab === "chat"}
          onClick={() => setMobileTab("chat")}
          label={t("fitness.tabChat")}
          icon={<MessageSquare className="h-4 w-4" />}
        />

        <BottomTab
          active={mobileTab === "diet"}
          onClick={() => handleSelectDomainTab("diet")}
          label={t("fitness.tabDiet")}
          icon={<Utensils className="h-4 w-4" />}
        />

        <button
          type="button"
          onClick={() => handleSelectDomainTab("live")}
          aria-current={mobileTab === "live" ? "page" : undefined}
          aria-label={
            hasActiveWorkout
              ? t("fitness.tabLiveActiveAria")
              : t("fitness.tabLive")
          }
          className="flex flex-1 flex-col items-center justify-center gap-0.5 py-1.5"
        >
          <span
            className={cn(
              "relative flex h-8 w-11 items-center justify-center rounded-full transition-colors",
              mobileTab === "live"
                ? "bg-accent text-accent-fg"
                : "bg-accent-soft text-accent",
            )}
          >
            <Play className="h-4 w-4 fill-current" />
            {hasActiveWorkout && (
              <span
                className={cn(
                  "absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full",
                  mobileTab === "live" ? "bg-primary" : "bg-accent",
                )}
              />
            )}
          </span>
          <span
            className={cn(
              "text-[10px] font-semibold",
              mobileTab === "live" ? "text-accent" : "text-secondary",
            )}
          >
            {hasActiveWorkout
              ? t("fitness.tabLiveShortActive")
              : t("fitness.tabLive")}
          </span>
        </button>

        <BottomTab
          active={mobileTab === "history"}
          onClick={() => handleSelectDomainTab("history")}
          label={t("fitness.tabHistory")}
          icon={<History className="h-4 w-4" />}
        />

        <BottomTab
          active={mobileTab === "metrics"}
          onClick={() => handleSelectDomainTab("metrics")}
          label={t("fitness.tabMetrics")}
          icon={<BarChart2 className="h-4 w-4" />}
        />
      </nav>
    </div>
  );
}
