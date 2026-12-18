import { useMemo, useState } from "react";
import { CalendarDays, List, Map as MapIcon, MapPin, Pencil, Plus, Upload } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import {
  Button,
  Chip,
  IconButton,
  QueryRetryState,
  SegmentedControl,
  Tooltip,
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

export interface TripsPanelProps {
  /** Il nome del viaggio (l'istanza attiva). */
  tripName: string | null;
  days: readonly TripDay[];
  stagesByDay: Record<string, TripStage[]>;
  documentsByStage: Record<string, TripDocument[]>;
  loading: boolean;
  failed: boolean;
  busy: boolean;
  onRetry: () => void;
  onNewDay: () => void;
  onEditDay: (day: TripDay) => void;
  onNewStage: (dayId: string) => void;
  onEditStage: (stage: TripStage) => void;
  onMoveStage: (stage: TripStage, direction: "up" | "down") => void;
  onOpenDocs: (stage: TripStage) => void;
  onImportCsv: () => void;
}

/**
 * Il contenuto del pannello **Viaggio** (ticket 179): il viaggio dell'istanza attiva —
 * linguette dei giorni, timeline delle tappe, mappa (214).
 *
 * È un componente di sola presentazione: riceve giorni, tappe e documenti già raggruppati e
 * chiama i callback del contenitore (`TripsApp`, che possiede query e mutazioni). Così si
 * può montare in un test con quattro oggetti finti, senza finta rete.
 *
 * La vista (Timeline · Mappa) e il giorno scelto sono stato **di interfaccia**: non
 * sopravvivono al reload e non vanno in giro per la shell.
 */
export function TripsPanel({
  tripName,
  days,
  stagesByDay,
  documentsByStage,
  loading,
  failed,
  busy,
  onRetry,
  onNewDay,
  onEditDay,
  onNewStage,
  onEditStage,
  onMoveStage,
  onOpenDocs,
  onImportCsv,
}: TripsPanelProps) {
  const [view, setView] = useState<TripsView>("timeline");
  const [selectedDayId, setSelectedDayId] = useState<string | null>(null);

  const activeDayId = resolveSelectedDayId(days, selectedDayId);
  const activeDay = days.find((day) => day.id === activeDayId) ?? null;
  const activeStages = activeDayId ? (stagesByDay[activeDayId] ?? []) : [];
  const collisions = useMemo(() => findTimeCollisions(activeStages), [activeStages]);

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
      {/* testata: il viaggio (nome dell'istanza), la vista, le azioni */}
      <header className="flex shrink-0 flex-col gap-2">
        <div className="min-w-0">
          <h2 className="truncate text-title font-semibold text-primary">
            {tripName ?? t("trips.appName")}
          </h2>
          <p className="text-micro text-muted">
            {days.length === 1
              ? t("trips.daysCountOne")
              : t("trips.daysCount", { count: days.length })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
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
          <div className="ml-auto flex items-center gap-1">
            <Tooltip label={t("trips.importCsv")} side="bottom">
              <IconButton
                size="md"
                variant="ghost"
                aria-label={t("trips.importCsv")}
                onClick={onImportCsv}
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
              </IconButton>
            </Tooltip>
            <Button
              variant="soft"
              size="sm"
              leadingIcon={<Plus className="h-3.5 w-3.5" />}
              onClick={onNewDay}
            >
              {t("trips.newDay")}
            </Button>
          </div>
        </div>
      </header>

      {days.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-panel border border-dashed border-subtle px-4 py-8 text-center">
          <CalendarDays className="h-5 w-5 text-muted" aria-hidden="true" />
          <p className="text-body font-medium text-primary">{t("trips.emptyTrip")}</p>
          <p className="text-meta text-secondary">{t("trips.emptyTripHint")}</p>
        </div>
      ) : (
        <>
          {/* i giorni: linguette scorrevoli; il giorno scelto è anche quello della mappa */}
          <div
            role="tablist"
            aria-label={t("trips.daysAria")}
            className="scroll-slim -mx-1 flex shrink-0 gap-2 overflow-x-auto px-1 pb-1"
          >
            {days.map((day, index) => (
              <Chip
                key={day.id}
                role="tab"
                aria-selected={day.id === activeDayId}
                active={day.id === activeDayId}
                tone="accent"
                onClick={() => setSelectedDayId(day.id)}
              >
                {dayTabLabel(day, index)}
              </Chip>
            ))}
          </div>

          {view === "map" ? (
            <TripMap
              days={days}
              stagesByDay={stagesByDay}
              selectedDay={activeDay}
              onSelectDay={setSelectedDayId}
            />
          ) : activeDay ? (
            <section className="flex shrink-0 flex-col gap-3" aria-label={activeDay.title}>
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <h3 className="break-words text-title font-semibold text-primary">
                    {activeDay.title}
                  </h3>
                  {activeDay.subtitle && (
                    <p className="text-meta text-secondary">{activeDay.subtitle}</p>
                  )}
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-meta text-secondary">
                    {dayMetaLine(activeDay) && <span>{dayMetaLine(activeDay)}</span>}
                    {activeDay.anchorAddress && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
                        {activeDay.anchorAddress}
                      </span>
                    )}
                    {!dayMetaLine(activeDay) &&
                      !activeDay.anchorAddress &&
                      !activeDay.subtitle && (
                        <span className="text-muted">{t("trips.dayMetaMissing")}</span>
                      )}
                  </p>
                </div>
                <Tooltip label={t("trips.editDay")} side="bottom">
                  <IconButton
                    size="md"
                    variant="ghost"
                    aria-label={t("trips.editDay")}
                    onClick={() => onEditDay(activeDay)}
                  >
                    <Pencil className="h-4 w-4" aria-hidden="true" />
                  </IconButton>
                </Tooltip>
              </div>

              <div className="flex items-center gap-2">
                <p className="text-micro text-muted">
                  {activeStages.length === 1
                    ? t("trips.dayStageCountOne")
                    : t("trips.dayStageCount", { count: activeStages.length })}
                </p>
                <Button
                  className="ml-auto"
                  variant="soft"
                  size="sm"
                  leadingIcon={<Plus className="h-3.5 w-3.5" />}
                  onClick={() => onNewStage(activeDay.id)}
                >
                  {t("trips.newStage")}
                </Button>
              </div>

              {activeStages.length === 0 ? (
                <div className="rounded-panel border border-dashed border-subtle px-4 py-6 text-center">
                  <p className="text-meta font-medium text-primary">{t("trips.dayStagesEmpty")}</p>
                  <p className="mt-1 text-micro text-secondary">
                    {t("trips.dayStagesEmptyHint")}
                  </p>
                </div>
              ) : (
                <ul className="flex flex-col gap-2 pb-2">
                  {activeStages.map((stage, index) => (
                    <StageCard
                      key={stage.id}
                      stage={stage}
                      position={index + 1}
                      total={activeStages.length}
                      documentCount={(documentsByStage[stage.id] ?? []).length}
                      colliding={collisions.has(stage.id)}
                      busy={busy}
                      onEdit={() => onEditStage(stage)}
                      onMove={(direction) => onMoveStage(stage, direction)}
                      onOpenDocs={() => onOpenDocs(stage)}
                    />
                  ))}
                </ul>
              )}
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
