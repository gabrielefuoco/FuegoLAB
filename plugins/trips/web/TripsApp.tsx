import { useCallback, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { AttachmentDto } from "@fuegolab/shared/apps";
import { AttachmentPreviewDialog } from "@/core/attachments/AttachmentPreviewDialog";
import {
  invalidateApp,
  invalidateDomain,
  useCurrentUserId,
  volatileQueryOptions,
} from "@/core/data";
import { useApiErrorToast } from "@/core/http/useApiErrorToast";
import { t } from "@/core/i18n/strings.it";
import { AppWorkspace } from "@/core/layout/AppWorkspace";
import { useToast } from "@/core/ui";
import type { TripDay, TripDocument, TripStage } from "../types";
import { CsvImportSheet } from "./components/CsvImportSheet";
import { DayEditSheet, type DayFormValues } from "./components/DayEditSheet";
import { StageEditSheet, type StageFormValues } from "./components/StageEditSheet";
import { StageWalletSheet } from "./components/StageWalletSheet";
import { TripsPanel } from "./components/TripsPanel";
import { planItineraryImport, type ItineraryImportRow } from "./csvImport";
import { tripsHitlRenderers } from "./hitl/tripsHitlRenderers";
import { tripsManifest } from "./manifest";
import {
  createDay,
  createDocument,
  createStage,
  deleteDay,
  deleteDocument,
  deleteStage,
  documentFileUrl,
  fetchDays,
  fetchDocuments,
  fetchStages,
  tripsKeys,
  updateDay,
  updateStage,
  uploadToWorkspace,
} from "./tripsApi";
import {
  groupDocumentsByStage,
  groupStagesByDay,
  mimeFromFilename,
  moveStageToDay,
  moveStageWithinDay,
  sortDays,
  sortStages,
  type StageMovePatch,
} from "./tripUtils";
import { useActiveTripsInstance } from "./useActiveTripsInstance";

/** Testo del campo → `null` se vuoto: il servizio normalizza comunque, qui si è espliciti. */
function nullableText(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** `moveStageToDay` torna `null` quando non c'è niente da spostare: qui si legge meglio. */
function movesOrNull(patches: StageMovePatch[] | null): StageMovePatch[] | null {
  return patches && patches.length > 0 ? patches : null;
}

/**
 * La vista **Viaggio** (ticket 179): il viaggio dell'istanza attiva.
 *
 * Il viaggio *è* l'istanza (ticket 175/177): qui non c'è nessuna dashboard di viaggi, c'è
 * la timeline di giorni e tappe di quel viaggio — con lo spazio della mappa (214), i
 * documenti per tappa e l'import CSV. Il pannello è quello del core (`AppWorkspace`):
 * trascinabile, a tutto schermo, pagina piena su telefono.
 *
 * Le chiamate portano sempre `?instance=<id>`: l'id lo risolve `useActiveTripsInstance`
 * dalla route (`/trips/i/<id>`), come fa il guscio. Questo componente possiede i dati
 * (query e mutazioni); il disegno della timeline sta in `TripsPanel`.
 */
export default function TripsApp() {
  const queryClient = useQueryClient();
  const userId = useCurrentUserId();
  const { showToast } = useToast();
  const reportError = useApiErrorToast();
  const { instanceId, name } = useActiveTripsInstance();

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

  // ── fogli e dialoghi aperti ────────────────────────────────────────────────
  const [daySheet, setDaySheet] = useState<{ day: TripDay | null } | null>(null);
  const [stageSheet, setStageSheet] = useState<{ stage: TripStage | null; dayId: string } | null>(
    null,
  );
  const [walletStageId, setWalletStageId] = useState<string | null>(null);
  const [csvOpen, setCsvOpen] = useState(false);
  const [previewDocId, setPreviewDocId] = useState<string | null>(null);

  const walletStage = walletStageId
    ? (stages.find((stage) => stage.id === walletStageId) ?? null)
    : null;
  const walletDocuments = walletStageId ? (documentsByStage[walletStageId] ?? []) : [];
  const previewDoc = previewDocId
    ? ((documentsQuery.data ?? []).find((doc) => doc.id === previewDocId) ?? null)
    : null;

  // ── mutazioni: una sola strada per invalidare e per mostrare l'errore ───────
  const [busyCount, setBusyCount] = useState(0);
  const busy = busyCount > 0;

  const mutate = useCallback(
    async (action: () => Promise<unknown>, errorFallback: string): Promise<boolean> => {
      if (!instanceId) return false;
      setBusyCount((count) => count + 1);
      try {
        await action();
        await invalidateDomain(queryClient, tripsKeys(userId, instanceId).root);
        return true;
      } catch (error) {
        reportError(error, errorFallback);
        return false;
      } finally {
        setBusyCount((count) => count - 1);
      }
    },
    [instanceId, queryClient, reportError, userId],
  );

  /**
   * Una conferma HITL tocca tutto il viaggio (giorni, tappe, documenti): l'invalidazione
   * condivisa del core più la famiglia del plugin — come fanno Libri e Fitness. Senza,
   * una proposta «aggiungi questa tappa» confermata in chat non comparirebbe qui.
   */
  const handleActionsCommitted = useCallback(() => {
    void invalidateApp(queryClient, { userId, appId: tripsManifest.id });
    if (instanceId) {
      void invalidateDomain(queryClient, tripsKeys(userId, instanceId).root);
    }
  }, [queryClient, userId, instanceId]);

  // ── giorni ─────────────────────────────────────────────────────────────────
  const handleDaySubmit = useCallback(
    async (values: DayFormValues) => {
      const editing = daySheet?.day ?? null;
      const patch = {
        title: values.title.trim(),
        subtitle: nullableText(values.subtitle),
        dayName: nullableText(values.dayName),
        dateStr: nullableText(values.dateStr),
        zones: nullableText(values.zones),
        anchorAddress: nullableText(values.anchorAddress),
      };
      const ok = await mutate(
        () =>
          editing && instanceId
            ? updateDay(instanceId, editing.id, patch)
            : createDay(instanceId!, patch),
        t("trips.saveDayError"),
      );
      if (!ok) return;
      showToast(editing ? t("trips.dayUpdated") : t("trips.dayCreated"), "success");
      setDaySheet(null);
    },
    [daySheet, instanceId, mutate, showToast],
  );

  const handleDayDelete = useCallback(async () => {
    const editing = daySheet?.day;
    if (!editing) return;
    const ok = await mutate(
      () => deleteDay(instanceId!, editing.id),
      t("trips.deleteDayError"),
    );
    if (!ok) return;
    showToast(t("trips.dayDeleted"), "success");
    setDaySheet(null);
  }, [daySheet, instanceId, mutate, showToast]);

  // ── tappe ──────────────────────────────────────────────────────────────────
  const handleStageSubmit = useCallback(
    async (values: StageFormValues) => {
      const editing = stageSheet?.stage ?? null;
      const common = {
        activityTitle: values.activityTitle.trim(),
        timeSlot: nullableText(values.timeSlot),
        icon: nullableText(values.icon),
        locationAddress: nullableText(values.locationAddress),
        description: nullableText(values.description),
        subSteps: values.subSteps,
      };
      // Coordinate: quelle scelte da un suggerimento (o già presenti) viaggiano esplicite,
      // così il server non rifà la ricerca. Se il luogo è stato riscritto a mano si mandano
      // `null`: le coordinate vecchie non valgono più e il server geocodifica l'indirizzo
      // nuovo (o salva la tappa «senza coordinate», senza mai un 500).
      const coords =
        values.lat !== null && values.lng !== null
          ? { lat: values.lat, lng: values.lng }
          : values.placeChanged
            ? { lat: null, lng: null }
            : {};

      const ok = await mutate(async () => {
        if (!editing) {
          await createStage(instanceId!, { ...common, ...coords, dayId: values.dayId });
          return;
        }
        // Cambio di giorno: si rinumera il giorno di partenza e quello di arrivo, e la
        // tappa va in coda (vedi `moveStageToDay`: è una regola pura, testata a parte).
        const moves =
          values.dayId !== editing.dayId
            ? movesOrNull(moveStageToDay(stages, editing.id, values.dayId))
            : null;
        const ownSortOrder = moves?.find((patch) => patch.id === editing.id)?.sortOrder;
        await updateStage(instanceId!, editing.id, {
          ...common,
          ...coords,
          dayId: values.dayId,
          ...(ownSortOrder !== undefined ? { sortOrder: ownSortOrder } : {}),
        });
        for (const patch of moves ?? []) {
          if (patch.id === editing.id) continue;
          await updateStage(instanceId!, patch.id, {
            dayId: patch.dayId,
            sortOrder: patch.sortOrder,
          });
        }
      }, t("trips.saveStageError"));

      if (!ok) return;
      showToast(editing ? t("trips.stageUpdated") : t("trips.stageCreated"), "success");
      setStageSheet(null);
    },
    [instanceId, mutate, showToast, stageSheet, stages],
  );

  const handleStageDelete = useCallback(async () => {
    const editing = stageSheet?.stage;
    if (!editing) return;
    const ok = await mutate(
      () => deleteStage(instanceId!, editing.id),
      t("trips.deleteStageError"),
    );
    if (!ok) return;
    showToast(t("trips.stageDeleted"), "success");
    setStageSheet(null);
  }, [instanceId, mutate, showToast, stageSheet]);

  const handleStageMove = useCallback(
    async (stage: TripStage, direction: "up" | "down") => {
      const patches = moveStageWithinDay(stagesByDay[stage.dayId] ?? [], stage.id, direction);
      if (!patches || patches.length === 0) return;
      const ok = await mutate(async () => {
        for (const patch of patches) {
          await updateStage(instanceId!, patch.id, { sortOrder: patch.sortOrder });
        }
      }, t("trips.saveStageError"));
      if (ok) showToast(t("trips.stageMoved"), "success");
    },
    [instanceId, mutate, showToast, stagesByDay],
  );

  // ── documenti ──────────────────────────────────────────────────────────────
  const handleAttach = useCallback(
    async (stageId: string, entry: { file: string; fileName: string; fileType: string }) => {
      const ok = await mutate(
        () => createDocument(instanceId!, { stageId, ...entry }),
        t("trips.saveDocumentError"),
      );
      if (ok) showToast(t("trips.walletAttached"), "success");
    },
    [instanceId, mutate, showToast],
  );

  const handleUpload = useCallback(
    async (stageId: string, file: File) => {
      const ok = await mutate(async () => {
        const entry = await uploadToWorkspace(instanceId!, file);
        await createDocument(instanceId!, {
          stageId,
          file: entry.path,
          fileName: entry.name,
          fileType: mimeFromFilename(entry.name),
        });
      }, t("trips.uploadDocumentError"));
      if (ok) showToast(t("trips.walletAttached"), "success");
    },
    [instanceId, mutate, showToast],
  );

  const handleDocumentDelete = useCallback(
    async (doc: TripDocument) => {
      const ok = await mutate(
        () => deleteDocument(instanceId!, doc.id),
        t("trips.deleteDocumentError"),
      );
      if (ok) showToast(t("trips.walletRemoved"), "success");
    },
    [instanceId, mutate, showToast],
  );

  // ── import CSV ─────────────────────────────────────────────────────────────
  const handleImport = useCallback(
    async (rows: ItineraryImportRow[]) => {
      if (rows.length === 0) return;
      const plan = planItineraryImport(rows, days.length);
      const existingDayIds = days.map((day) => day.id);
      const ok = await mutate(async () => {
        const createdDayIds: string[] = [];
        for (const title of plan.newDayTitles) {
          const created = await createDay(instanceId!, { title });
          createdDayIds.push(created.id);
        }
        const dayIds = [...existingDayIds, ...createdDayIds];
        for (const stage of plan.stages) {
          const dayId = dayIds[stage.daySlot];
          if (!dayId) continue;
          await createStage(instanceId!, {
            dayId,
            activityTitle: stage.activityTitle,
            timeSlot: stage.timeSlot || null,
            description: stage.description,
            locationAddress: stage.locationAddress,
            // Come in Viaggetto: una tappa importata nasce con la spilla, l'agente o la
            // mappa (214) le mettono le coordinate.
            icon: "📍",
          });
        }
      }, t("trips.saveStageError"));
      if (!ok) return;
      setCsvOpen(false);
      showToast(
        t("trips.csvImported", {
          stages: plan.stages.length,
          days: days.length + plan.newDayTitles.length,
        }),
        "success",
      );
    },
    [days, instanceId, mutate, showToast],
  );

  // ── anteprima documento: il dialogo del core (ticket 169) sul file dell'istanza ──
  const previewAttachment: AttachmentDto | null =
    previewDoc && instanceId
      ? {
          id: previewDoc.id,
          filename: previewDoc.fileName,
          mime: previewDoc.fileType,
          // Il documento è un riferimento al file del workspace: il modello non porta la
          // dimensione, e `formatBytes(-1)` mostra «—» invece di uno zero inventato.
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
      busy={busy}
      onRetry={() => {
        void daysQuery.refetch();
        void stagesQuery.refetch();
        void documentsQuery.refetch();
      }}
      onNewDay={() => setDaySheet({ day: null })}
      onEditDay={(day) => setDaySheet({ day })}
      onNewStage={(dayId) => setStageSheet({ stage: null, dayId })}
      onEditStage={(stage) => setStageSheet({ stage, dayId: stage.dayId })}
      onMoveStage={(stage, direction) => void handleStageMove(stage, direction)}
      onOpenDocs={(stage) => setWalletStageId(stage.id)}
      onImportCsv={() => setCsvOpen(true)}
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
      hitlRenderers={tripsHitlRenderers}
      onActionsCommitted={handleActionsCommitted}
      panel={{ label: t("trips.panelLabel"), content: panelContent }}
      overlay={
        <>
          <DayEditSheet
            open={daySheet !== null}
            day={daySheet?.day ?? null}
            suggestedTitle={`Giorno ${days.length + 1}`}
            busy={busy}
            onClose={() => setDaySheet(null)}
            onSubmit={(values) => void handleDaySubmit(values)}
            onDelete={() => void handleDayDelete()}
          />
          <StageEditSheet
            open={stageSheet !== null}
            stage={stageSheet?.stage ?? null}
            dayId={stageSheet?.dayId ?? days[0]?.id ?? ""}
            instanceId={instanceId ?? ""}
            days={days}
            busy={busy}
            onClose={() => setStageSheet(null)}
            onSubmit={(values) => void handleStageSubmit(values)}
            onDelete={() => void handleStageDelete()}
          />
          <StageWalletSheet
            open={walletStage !== null}
            stage={walletStage}
            instanceId={instanceId ?? ""}
            documents={walletDocuments}
            busy={busy}
            onClose={() => setWalletStageId(null)}
            onAttach={(entry) => {
              if (walletStage) void handleAttach(walletStage.id, entry);
            }}
            onUpload={(file) => {
              if (walletStage) void handleUpload(walletStage.id, file);
            }}
            onOpen={(doc) => setPreviewDocId(doc.id)}
            onDelete={(doc) => void handleDocumentDelete(doc)}
          />
          <CsvImportSheet
            open={csvOpen}
            busy={busy}
            onClose={() => setCsvOpen(false)}
            onImport={(rows) => void handleImport(rows)}
          />
          <AttachmentPreviewDialog
            attachment={previewAttachment}
            onClose={() => setPreviewDocId(null)}
          />
        </>
      }
    />
  );
}
