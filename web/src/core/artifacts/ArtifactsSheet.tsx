import { useEffect, useRef, useState } from "react";
import { Pin, Trash2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import type { ArtifactDto } from "@fuegolab/shared/artifacts";
import { artifactsKeys, useCurrentUserId, useDataVersion } from "@/core/data";
import { t } from "@/core/i18n/strings.it";
import { ResponsiveSheet, useToast } from "@/core/ui";
import { WidgetRenderer } from "@/core/widgets/WidgetRenderer";
import type { WidgetToolProvider } from "@/core/widgets/toolProvider";
import { useArtifactMutations, useArtifactsQuery } from "./queries";

/**
 * Gli artefatti dell'app: i widget che la persona ha fissato.
 *
 * Perché una sheet e non una tab del pannello: il **pannello è del plugin** (è lui a
 * dichiararne il contenuto), gli artefatti sono del **core**. Metterli lì dentro
 * significherebbe che ogni plugin deve conoscere il meccanismo degli artefatti, cioè
 * rompere il confine che `gate:fourth-app` difende. La sheet è del core, si apre
 * dall'header e funziona su telefono.
 *
 * Da dove vengono i dati: da React Query (`useArtifactsQuery`), non più da un `fetch`
 * dentro un `useEffect` con un contatore `revision`. La lista si rilegge quando la sheet
 * si apre (`enabled`), quando la finestra torna in primo piano, e quando `pin`/`delete`
 * invalidano la chiave.
 */
export interface ArtifactsSheetProps {
  open: boolean;
  onClose: () => void;
  appId: string;
  /**
   * @deprecated Non serve più: la freschezza la decide l'invalidazione (React Query).
   * Resta accettato perché `core/layout/AppWorkspace` lo passa ancora (e questo lavoro
   * non tocca la cornice): un suo cambiamento forza una rilettura, che è innocuo.
   * Da togliere quando la cornice nuova è dentro.
   */
  revision?: number;
  onCountChange?: (count: number) => void;
  /**
   * Sorgenti dati dei widget fissati che contengono `Query(...)`: "dati freschi
   * all'apertura", come dice DESIGN.md. Arriva dal workspace, non si ricostruisce qui.
   */
  toolProvider?: WidgetToolProvider;
}

export function ArtifactsSheet({
  open,
  onClose,
  appId,
  revision = 0,
  onCountChange,
  toolProvider,
}: ArtifactsSheetProps) {
  const queryClient = useQueryClient();
  const userId = useCurrentUserId();
  const dataVersion = useDataVersion();
  const { remove } = useArtifactMutations(appId);
  const [apertoId, setApertoId] = useState<string | null>(null);
  const { showToast } = useToast();

  const { data: items = [], error } = useArtifactsQuery(appId, { enabled: open });

  // Il contatore nell'header è della cornice: lo alimentiamo noi quando la lista cambia.
  const onCountChangeRef = useRef(onCountChange);
  onCountChangeRef.current = onCountChange;
  useEffect(() => {
    if (!open) return;
    if (!items) return;
    onCountChangeRef.current?.(items.length);
  }, [items, open]);

  // Compatibilità con la cornice vecchia (`revision`): un suo scatto vale una rilettura.
  useEffect(() => {
    if (!open || revision === 0) return;
    void queryClient.invalidateQueries({
      queryKey: artifactsKeys.byApp(userId, appId),
    });
  }, [revision, open, appId, queryClient, userId]);

  const aperto = items.find((a) => a.id === apertoId) ?? null;

  const rimuovi = (artifact: ArtifactDto) => {
    remove.mutate(artifact.id, {
      onSuccess: () => {
        if (apertoId === artifact.id) setApertoId(null);
        showToast("Artefatto rimosso");
      },
      onError: (e) =>
        showToast(
          e instanceof Error ? e.message : "Non sono riuscito a rimuoverlo",
          "error",
        ),
    });
  };

  return (
    <ResponsiveSheet open={open} onClose={onClose} title={t("artifacts.title")}>
      {aperto ? (
        <div className="space-y-3">
          <button
            type="button"
            onClick={() => setApertoId(null)}
            className="text-meta text-accent hover:underline"
          >
            ← Tutti gli artefatti
          </button>
          <h3 className="text-title font-medium text-primary">{aperto.title}</h3>
          {/*
            La `key` contiene la `dataVersion`: quando qualcosa viene invalidato il widget
            si rimonta e il suo `Query()` rilegge. Senza, con il pannello sempre montato,
            resterebbe il dato di quando è stato aperto (DESIGN.md → «Il caso che si
            dimentica»).
          */}
          <WidgetRenderer
            key={`${aperto.id}-${dataVersion}`}
            response={aperto.spec}
            {...(toolProvider ? { toolProvider } : {})}
          />
        </div>
      ) : (
        <div className="space-y-2">
          {error ? (
            <p className="text-meta text-danger">
              {error instanceof Error ? error.message : "Errore nel caricamento"}
            </p>
          ) : null}
          {items.length === 0 && !error ? (
            <p className="text-meta text-muted">
              Niente di fissato in questa app. Quando un widget ti serve, usa «Fissa» sulla
              sua scheda: resta qui e si riapre quando vuoi.
            </p>
          ) : null}
          {items.map((artifact) => (
            <div
              key={artifact.id}
              // Il padding sta **dentro** il bottone e non sulla riga: prima l'area toccabile era
              // la sola scritta (17px) mentre la riga sembrava alta il doppio. Su touch si sbagliava.
              className="flex items-center gap-2 rounded-control bg-elevated/50 pl-3"
            >
              <Pin className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden />
              <button
                type="button"
                onClick={() => setApertoId(artifact.id)}
                className="tap-target min-w-0 flex-1 truncate py-2.5 text-left text-meta font-medium text-primary hover:underline"
              >
                {artifact.title}
              </button>
              <span className="shrink-0 text-micro text-muted">
                {artifact.scope === "global"
                  ? "generale"
                  : artifact.pinnedAt
                    ? new Date(artifact.pinnedAt).toLocaleDateString("it-IT")
                    : ""}
              </span>
              {artifact.scope === "global" ? null : (
                <button
                  type="button"
                  onClick={() => rimuovi(artifact)}
                  aria-label={`Rimuovi ${artifact.title}`}
                  className="tap-target tap-target-square mr-1 shrink-0 rounded-full p-1.5 text-muted transition-colors hover:bg-danger-soft hover:text-danger"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </ResponsiveSheet>
  );
}
