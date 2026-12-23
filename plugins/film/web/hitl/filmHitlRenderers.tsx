import { AlertTriangle } from "lucide-react";
import type { PendingAction } from "@fuegolab/shared/hitl";
import { HitlReceiptRow } from "@/core/hitl/HitlReceiptRow";
import type { HitlCardBodyProps, HitlRendererEntry } from "@/core/hitl/types";
import { Chip } from "@/core/ui";
import { FILM_STRINGS } from "../strings";

export interface FilmDeleteProfileHitlPayload {
  profileId: string;
  name: string;
  tipo?: "generale" | "anime" | "bambini";
  emoji?: string;
  attivo?: boolean;
  losses: string[];
}

function tipoLabel(tipo?: FilmDeleteProfileHitlPayload["tipo"]): string | null {
  if (tipo === "anime") return FILM_STRINGS.profileTypeAnime;
  if (tipo === "bambini") return FILM_STRINGS.profileTypeBambini;
  if (tipo === "generale") return FILM_STRINGS.profileTypeGenerale;
  return null;
}

function DeleteProfileBody({
  draft,
}: HitlCardBodyProps<FilmDeleteProfileHitlPayload>) {
  const tipo = tipoLabel(draft.tipo);
  const losses =
    Array.isArray(draft.losses) && draft.losses.length > 0
      ? draft.losses
      : FILM_STRINGS.profileDeleteLosses;

  return (
    <div className="space-y-3" data-testid="hitl-film-elimina-profilo">
      <div className="flex flex-wrap items-center gap-2">
        {draft.emoji ? (
          <span aria-hidden="true" className="text-body">
            {draft.emoji}
          </span>
        ) : null}
        <span className="text-body font-semibold text-primary">
          {draft.name}
        </span>
        {tipo ? (
          <Chip size="sm" tone={draft.tipo === "anime" ? "accent" : "neutral"}>
            {tipo}
          </Chip>
        ) : null}
        {draft.attivo ? (
          <Chip size="sm" tone="accent">
            {FILM_STRINGS.profileActive}
          </Chip>
        ) : null}
      </div>

      <div className="rounded-control border border-subtle bg-canvas px-3 py-2.5 text-meta">
        <div className="mb-1.5 flex items-center gap-1.5 font-medium text-primary">
          <AlertTriangle
            className="h-3.5 w-3.5 shrink-0 text-danger"
            aria-hidden="true"
          />
          <span>{FILM_STRINGS.hitlDeleteProfileIntro}</span>
        </div>
        <ul className="list-disc space-y-1 pl-5 text-secondary">
          {losses.map((loss) => (
            <li key={loss}>{loss}</li>
          ))}
        </ul>
      </div>

      {draft.attivo ? (
        <p className="text-micro text-secondary">
          {FILM_STRINGS.hitlDeleteProfileActiveNote}
        </p>
      ) : null}
    </div>
  );
}

function DeleteProfileReceipt({
  action,
}: {
  action: PendingAction<FilmDeleteProfileHitlPayload>;
}) {
  return (
    <HitlReceiptRow
      status={action.status}
      tone="danger"
      title={FILM_STRINGS.hitlDeleteProfileReceiptRemoved(action.payload.name)}
      rejectedTitle={FILM_STRINGS.hitlDeleteProfileReceiptKept(
        action.payload.name,
      )}
      strikeRejected={false}
      rejectedLabel={null}
    />
  );
}

const deleteProfileRenderer: HitlRendererEntry<FilmDeleteProfileHitlPayload> = {
  getHeader: () => ({
    label: FILM_STRINGS.hitlDeleteProfileHeader,
    tone: "danger",
  }),
  CardBody: DeleteProfileBody,
  ReceiptRow: DeleteProfileReceipt,
};

export const filmHitlRenderers: Record<string, HitlRendererEntry<any>> = {
  "film.elimina_profilo": deleteProfileRenderer,
};
