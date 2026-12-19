import { useCallback, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { AttachmentDto } from "@fuegolab/shared/apps";
import { AttachmentPreviewDialog } from "@/core/attachments/AttachmentPreviewDialog";
import {
  invalidateApp,
  invalidateDomain,
  useCurrentUserId,
  volatileQueryOptions,
} from "@/core/data";
import { t } from "@/core/i18n/strings.it";
import { AppWorkspace, type WorkspacePanelState } from "@/core/layout/AppWorkspace";
import type { TripDay, TripStage } from "../types";
import { TripsPanel } from "./components/TripsPanel";
import { tripsHitlRenderers } from "./hitl/tripsHitlRenderers";
import { tripsManifest } from "./manifest";
import {
  documentFileUrl,
  fetchDays,
  fetchDocuments,
  fetchStages,
  tripsKeys,
} from "./tripsApi";
import {
  buildStageModificationPrompt,
  groupDocumentsByStage,
  groupStagesByDay,
  sortDays,
  sortStages,
} from "./tripUtils";
import { useActiveTripsInstance } from "./useActiveTripsInstance";

/**
 * La vista **Viaggio** (sola lettura): mostra l'itinerario dell'istanza attiva
 * (giorni, tappe ricche, mappa, documenti in lettura). Ogni modifica passa dal
 * Pianificatore in chat e dalle conferme HITL.
 */
export default function TripsApp() {
  const queryClient = useQueryClient();
  const userId = useCurrentUserId();
  const { instanceId, name } = useActiveTripsInstance();
  const panelState = useRef<WorkspacePanelState | null>(null);
  const [draft, setDraft] = useState<{ text: string; nonce: number } | null>(null);
  const [previewDocId, setPreviewDocId] = useState<string | null>(null);

  const keys = useMemo(
    () => tripsKeys(userId, instanceId ?? "nessun-viaggio"),
    [userId, instanceId],
  );

  const daysQuery = useQuery({
    queryKey: keys.days,
    queryFn: () => fetchDays(instanceId!),
    enabled: Boolean(instanceId),
    ...volatileQueryOptions,
  });
  const stagesQuery = useQuery({
    queryKey: keys.stages,
    queryFn: () => fetchStages(instanceId!),
    enabled: Boolean(instanceId),
    ...volatileQueryOptions,
  });
  const documentsQuery = useQuery({
    queryKey: keys.documents,
    queryFn: () => fetchDocuments(instanceId!),
    enabled: Boolean(instanceId),
    ...volatileQueryOptions,
  });

  const days = useMemo(() => sortDays(daysQuery.data ?? []), [daysQuery.data]);
  const stages = useMemo(() => sortStages(stagesQuery.data ?? []), [stagesQuery.data]);
  const stagesByDay = useMemo(() => groupStagesByDay(stages), [stages]);
  const documentsByStage = useMemo(
    () => groupDocumentsByStage(documentsQuery.data ?? []),
    [documentsQuery.data],
  );

  const previewDoc = previewDocId
    ? ((documentsQuery.data ?? []).find((doc) => doc.id === previewDocId) ?? null)
    : null;

  /**
   * Una conferma HITL tocca tutto il viaggio (giorni, tappe, documenti): invalidazione
   * condivisa del core più la famiglia del plugin.
   */
  const handleActionsCommitted = useCallback(() => {
    void invalidateApp(queryClient, { userId, appId: tripsManifest.id });
    if (instanceId) {
      void invalidateDomain(queryClient, tripsKeys(userId, instanceId).root);
    }
  }, [queryClient, userId, instanceId]);

  const handleAskModification = useCallback((stage: TripStage, day: TripDay) => {
    setDraft({
      text: buildStageModificationPrompt(stage, day.title),
      nonce: Date.now(),
    });
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      panelState.current?.close();
    } else if (panelState.current?.fullscreen) {
      panelState.current.setFullscreen(false);
    }
  }, []);

  const previewAttachment: AttachmentDto | null =
    previewDoc && instanceId
      ? {
          id: previewDoc.id,
          filename: previewDoc.fileName,
          mime: previewDoc.fileType,
          size: -1,
          url: documentFileUrl(instanceId, previewDoc.id),
        }
      : null;

  const panelContent = instanceId ? (
    <TripsPanel
      tripName={name}
      days={days}
      stagesByDay={stagesByDay}
      documentsByStage={documentsByStage}
      loading={daysQuery.isLoading}
      failed={daysQuery.isError}
      onRetry={() => {
        void daysQuery.refetch();
        void stagesQuery.refetch();
        void documentsQuery.refetch();
      }}
      onOpenDocument={(doc) => setPreviewDocId(doc.id)}
      onAskModification={handleAskModification}
    />
  ) : (
    <div className="flex h-full flex-col items-center justify-center gap-1 px-4 text-center">
      <p className="text-body font-medium text-primary">{t("trips.noTrip")}</p>
      <p className="text-meta text-secondary">{t("trips.noTripHint")}</p>
    </div>
  );

  return (
    <AppWorkspace
      manifest={tripsManifest}
      panelStateRef={panelState}
      hitlRenderers={tripsHitlRenderers}
      pendingDraft={draft ?? undefined}
      onActionsCommitted={handleActionsCommitted}
      panel={{ label: t("trips.panelLabel"), content: panelContent }}
      overlay={
        <AttachmentPreviewDialog
          attachment={previewAttachment}
          onClose={() => setPreviewDocId(null)}
        />
      }
    />
  );
}
