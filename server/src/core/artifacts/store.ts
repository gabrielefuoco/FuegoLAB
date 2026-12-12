import type { ArtifactDto } from "@fuegolab/shared/artifacts";
import type { CoreDb } from "../db/client";
import { artifacts } from "../db/schema";

/**
 * Le due operazioni che scrivono in `artifacts`, in un posto solo.
 *
 * Chi pinna un widget sono in due, e devono comportarsi uguale:
 * - la persona, con `POST /api/apps/:appId/artifacts` (il gesto «Fissa»);
 * - l'agente, ma **solo** dopo la conferma della card `pin_page` (HITL).
 *
 * Duplicare l'INSERT avrebbe significato due `library` di default, due `scope`, due
 * `pinnedAt` da tenere allineati a mano. Qui c'è la riga, e la riga è una.
 */
export type ArtifactRow = typeof artifacts.$inferSelect;

/**
 * Ciò che serve per scrivere: il `db` del core **o** la transazione HITL (che dentro
 * `commit` è l'unica connessione ammessa). Entrambi hanno `insert`.
 */
export type ArtifactWriteDb = Pick<CoreDb, "insert">;

export function serializeArtifact(row: ArtifactRow): ArtifactDto {
  return {
    id: row.id,
    appId: row.appId,
    chatId: row.chatId ?? null,
    messageId: row.messageId ?? null,
    scope: row.scope,
    library: row.library,
    title: row.title,
    spec: row.spec,
    hasLiveData: Boolean(row.dataBindingsJson),
    pinnedAt: new Date(row.pinnedAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
}

/**
 * Inserisce la riga e restituisce il DTO. Sincrona di proposito: dentro `commit` di un
 * handler HITL non si può sospendere (bun:sqlite), e una `insert` di una riga non ha
 * niente da attendere.
 */
export function insertArtifact(
  db: ArtifactWriteDb,
  row: typeof artifacts.$inferInsert,
): ArtifactDto {
  db.insert(artifacts).values(row).run();
  return serializeArtifact({ ...row, dataBindingsJson: null } as ArtifactRow);
}
