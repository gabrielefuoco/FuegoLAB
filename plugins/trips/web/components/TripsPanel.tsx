import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, List, Map as MapIcon, MapPin } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import {
  Chip,
  QueryRetryState,
  SegmentedControl,
  cn,
  useChangedAfterMount,
} from "@/core/ui";
import { Skeleton } from "@/core/ui/shadcn/skeleton";
import type { TripDay, TripDocument, TripStage } from "../../types";
import {
  dayMetaLine,
  dayTabLabel,
  findTimeCollisions,
  resolveSelectedDayId,
} from "../tripUtils";
import { StageCard } from "./StageCard";
import { TripMap } from "./TripMap";

export type TripsView = "timeline" | "map";

/**
 * Sfumatura ai bordi della riga dei giorni: quando i giorni sono più di quanti ne stiano
 * nella larghezza del pannello il bordo sfuma e dice «ce n'è altri di là», senza badge né
 * frecce.
 */
export function edgeMask(left: boolean, right: boolean): string | undefined {
  if (!left && !right) return undefined;
  const stops = [
    ...(left ? ["transparent 0", "#000 1.5rem"] : ["#000 0"]),
    ...(right ? ["#000 calc(100% - 1.5rem)", "transparent 100%"] : ["#000 100%"]),
  ];
  return `linear-gradient(to right, ${stops.join(", ")})`;
}

function DayTabs({
  days,
  activeDayId,
  onSelect,
}: {
  days: readonly TripDay[];
  activeDayId: string | null;
  onSelect: (dayId: string) => void;
}) {
  const rowRef = useRef<HTMLDivElement | null>(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const update = () => {
      const right = row.scrollWidth - row.clientWidth - row.scrollLeft > 2;
      const left = row.scrollLeft > 2;
      setEdges((prev) =>
        prev.left === left && prev.right === right ? prev : { left, right },
      );
    };
    update();
    row.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(row);
    return () => {
      row.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [days]);

  const mask = edgeMask(edges.left, edges.right);

  return (
    <div
      ref={rowRef}
      role="tablist"
      aria-label={t("trips.daysAria")}
      className="scroll-slim -mx-1 flex shrink-0 gap-2 overflow-x-auto px-1 pb-1"
      style={mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined}
    >
      {days.map((day, index) => (
        <Chip
          key={day.id}
          role="tab"
          aria-selected={day.id === activeDayId}
          active={day.id === activeDayId}
          tone="accent"
          onClick={() => onSelect(day.id)}
        >
          {dayTabLabel(day, index)}
        </Chip>
      ))}
    </div>
  );
}

export interface TripsPanelProps {
  /** Il nome del viaggio (l'istanza attiva). */
  tripName: string | null;
  days: readonly TripDay[];
  stagesByDay: Record<string, TripStage[]>;
  documentsByStage: Record<string, TripDocument[]>;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  onOpenDocument: (doc: TripDocument) => void;
  onAskModification?: (stage: TripStage, day: TripDay) => void;
}

/**
 * Il contenuto del pannello **Viaggio** in sola lettura:
 * intestazione viaggio, selettore Timeline/Mappa, linguette dei giorni con sfumatura,
 * header del giorno, card tappe ricche e suggerimento testuale per modificare via chat.
 */
export function TripsPanel({
  tripName,
  days,
  stagesByDay,
  documentsByStage,
  loading,
  failed,
  onRetry,
  onOpenDocument,
  onAskModification,
}: TripsPanelProps) {
  const [view, setView] = useState<TripsView>("timeline");
  const [selectedDayId, setSelectedDayId] = useState<string | null>(null);

  const activeDayId = resolveSelectedDayId(days, selectedDayId);
  const activeDay = days.find((day) => day.id === activeDayId) ?? null;
  const activeStages = activeDayId ? (stagesByDay[activeDayId] ?? []) : [];
  const collisions = useMemo(() => findTimeCollisions(activeStages), [activeStages]);
  const viewAnimated = useChangedAfterMount(view);
  const dayAnimated = useChangedAfterMount(activeDayId);

  if (loading) {
    return (
      <div className="flex flex-col gap-2 p-3" aria-busy="true">
        <Skeleton className="h-9 w-2/3" />
        <Skeleton className="h-8 w-1/2" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }

  if (failed) {
    return <QueryRetryState message={t("trips.loadError")} onRetry={onRetry} />;
  }

  return (
    <div className="scroll-slim flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
      {/* Testata: titolo viaggio e vista Timeline/Mappa */}
      <header className="flex shrink-0 flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-micro font-medium uppercase tracking-wider text-muted">
            {t("trips.kicker")}
          </p>
          <h2 className="truncate text-display font-medium text-primary">
            {tripName ?? t("trips.appName")}
          </h2>
          <p className="mt-0.5 text-meta text-muted">
            {days.length === 1
              ? t("trips.daysCountOne")
              : t("trips.daysCount", { count: days.length })}
          </p>
        </div>
        <SegmentedControl<TripsView>
          ariaLabel={t("trips.panelLabel")}
          size="sm"
          value={view}
          onChange={setView}
          options={[
            { value: "timeline", label: t("trips.tabTimeline"), icon: List },
            { value: "map", label: t("trips.tabMap"), icon: MapIcon },
          ]}
        />
      </header>

      {days.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-panel border border-dashed border-subtle px-4 py-8 text-center">
          <CalendarDays className="h-5 w-5 text-muted" aria-hidden="true" />
          <p className="text-body font-medium text-primary">{t("trips.emptyTrip")}</p>
          <p className="text-meta text-secondary">{t("trips.emptyTripHint")}</p>
        </div>
      ) : (
        <>
          <DayTabs
            days={days}
            activeDayId={activeDayId}
            onSelect={setSelectedDayId}
          />

          {view === "map" ? (
            <TripMap
              days={days}
              stagesByDay={stagesByDay}
              selectedDay={activeDay}
              onSelectDay={setSelectedDayId}
            />
          ) : activeDay ? (
            <section
              key={activeDay.id}
              className={cn(
                "flex shrink-0 flex-col gap-3",
                (viewAnimated || dayAnimated) && "motion-rise-fast",
              )}
              aria-label={activeDay.title}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <h3 className="break-words text-title font-medium text-primary">
                    {activeDay.title}
                  </h3>
                  {activeDay.subtitle && (
                    <p className="mt-0.5 text-meta text-secondary">{activeDay.subtitle}</p>
                  )}
                  {(dayMetaLine(activeDay) || activeDay.anchorAddress) && (
                    <div className="mt-1 flex flex-col gap-0.5 text-meta text-secondary">
                      {dayMetaLine(activeDay) && <span>{dayMetaLine(activeDay)}</span>}
                      {activeDay.anchorAddress && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3 w-3 shrink-0 text-accent" aria-hidden="true" />
                          <span className="min-w-0 break-words">{activeDay.anchorAddress}</span>
                        </span>
                      )}
                    </div>
                  )}
                </div>
                <p className="shrink-0 text-right text-meta tabular-nums text-muted">
                  {activeStages.length === 1
                    ? t("trips.dayStageCountOne")
                    : t("trips.dayStageCount", { count: activeStages.length })}
                </p>
              </div>

              {activeStages.length === 0 ? (
                <div className="rounded-panel border border-dashed border-subtle px-4 py-6 text-center">
                  <p className="text-meta font-medium text-primary">{t("trips.dayStagesEmpty")}</p>
                  <p className="mt-1 text-micro text-secondary">
                    {t("trips.dayStagesEmptyHint")}
                  </p>
                </div>
              ) : (
                <ul className="flex flex-col gap-2.5">
                  {activeStages.map((stage) => (
                    <StageCard
                      key={stage.id}
                      stage={stage}
                      documents={documentsByStage[stage.id] ?? []}
                      colliding={collisions.has(stage.id)}
                      onOpenDocument={onOpenDocument}
                      {...(onAskModification
                        ? { onAskModification: () => onAskModification(stage, activeDay) }
                        : {})}
                    />
                  ))}
                </ul>
              )}

              <p className="pb-2 pt-2 text-center text-meta text-muted">
                {t("trips.readOnlyHintPrefix")}{" "}
                <span className="font-medium text-secondary">
                  {t("trips.readOnlyHintAction")}
                </span>
                .
              </p>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
