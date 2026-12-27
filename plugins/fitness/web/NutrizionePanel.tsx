import { useMemo, useState } from "react";
import { t } from "@/core/i18n/strings.it";
import {
  UnderlineTabs,
  cn,
  useChangedAfterMount,
  type UnderlineTabItem,
} from "@/core/ui";
import { CorpoView } from "./CorpoPanel";
import { OggiView } from "./components/OggiView";
import { PianoView } from "./components/PianoView";
import { RicetteView } from "./components/RicetteView";
import { useFitnessDraft } from "./fitnessDraftContext";
import { useActiveFitnessInstance } from "./useActiveFitnessInstance";

type NutrizioneTab = "oggi" | "piano" | "ricette" | "corpo";

/**
 * Il pannello dell'agente **dietitian** (mappa 12, ticket 230): `Nutrizione`, con quattro
 * sezioni — Oggi, Piano, Ricette e Corpo (la stessa vista del pannello Palestra). La
 * sezione `Alimenti` non esiste più: gli alimenti li cerca l'agente in chat.
 */
export function NutrizionePanel() {
  const [tab, setTab] = useState<NutrizioneTab>("oggi");
  const tabAnimated = useChangedAfterMount(tab);
  const openDraft = useFitnessDraft();
  const { instanceId } = useActiveFitnessInstance();

  const items = useMemo<readonly UnderlineTabItem<NutrizioneTab>[]>(
    () => [
      { id: "oggi", label: t("fitnessDiet.tabToday") },
      { id: "piano", label: t("fitnessDiet.tabPlan") },
      { id: "ricette", label: t("fitnessDiet.tabRecipes") },
      { id: "corpo", label: t("fitness.tabCorpo") },
    ],
    [],
  );

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      <UnderlineTabs
        ariaLabel={t("fitness.panelNutrizione")}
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
          {tab === "oggi" ? <OggiView onOpenChatDraft={openDraft} /> : null}
          {tab === "piano" ? <PianoView onOpenChatDraft={openDraft} /> : null}
          {tab === "ricette" ? (
            <RicetteView onOpenChatDraft={openDraft} />
          ) : null}
          {tab === "corpo" ? <CorpoView /> : null}
        </div>
      </div>
      {/* Attribuzione delle fonti del catalogo alimenti (licenze CREA/OFF, ticket 238). */}
      <p className="shrink-0 border-t border-subtle bg-surface px-4 py-2 text-micro text-muted">
        {t("fitnessDiet.attribution")}
      </p>
    </div>
  );
}
