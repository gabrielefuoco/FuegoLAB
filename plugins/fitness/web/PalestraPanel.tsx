import { useMemo, useState } from "react";
import { t } from "@/core/i18n/strings.it";
import {
  UnderlineTabs,
  cn,
  useChangedAfterMount,
  type UnderlineTabItem,
} from "@/core/ui";
import { CorpoView } from "./CorpoPanel";
import { LiveWorkoutView } from "./components/LiveWorkoutView";
import { MetricsView } from "./components/MetricsView";
import { WorkoutHistoryView } from "./components/WorkoutHistoryView";
import { useFitnessDraft } from "./fitnessDraftContext";
import { useActiveFitnessInstance } from "./useActiveFitnessInstance";

type PalestraTab = "allenamento" | "storico" | "metriche" | "corpo";

/**
 * Il pannello dell'agente **gym-coach** (mappa 12, ticket 230): `Palestra`, con quattro
 * sezioni — Allenamento (banco di lavoro), Storico, Metriche e Corpo (la vista condivisa col
 * Nutrizionista). La navigazione è di `UnderlineTabs` in testa al pannello (D7): il guscio,
 * con i pannelli per agente, non disegna più una barra propria.
 */
export function PalestraPanel() {
  const [tab, setTab] = useState<PalestraTab>("allenamento");
  const tabAnimated = useChangedAfterMount(tab);
  const openDraft = useFitnessDraft();
  const { instanceId } = useActiveFitnessInstance();

  const items = useMemo<readonly UnderlineTabItem<PalestraTab>[]>(
    () => [
      { id: "allenamento", label: t("fitness.tabTraining") },
      { id: "storico", label: t("fitness.tabHistory") },
      { id: "metriche", label: t("fitness.tabMetrics") },
      { id: "corpo", label: t("fitness.tabCorpo") },
    ],
    [],
  );

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      <UnderlineTabs
        ariaLabel={t("fitness.panelPalestra")}
        items={items}
        value={tab}
        onChange={setTab}
        className="shrink-0 bg-surface px-4"
      />
      <div
        key={instanceId ?? "default"}
        className="flex min-h-0 flex-1 flex-col"
      >
        <div
          key={tab}
          className={cn(
            "flex min-h-0 flex-1 flex-col",
            tabAnimated && "motion-rise-fast",
          )}
        >
          {tab === "allenamento" ? <LiveWorkoutView /> : null}
          {tab === "storico" ? (
            <WorkoutHistoryView onOpenLive={() => setTab("allenamento")} />
          ) : null}
          {tab === "metriche" ? (
            <MetricsView onOpenChatDraft={openDraft} />
          ) : null}
          {tab === "corpo" ? <CorpoView /> : null}
        </div>
      </div>
    </div>
  );
}
