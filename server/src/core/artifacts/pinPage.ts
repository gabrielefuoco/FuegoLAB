import { createHash } from "node:crypto";
import {
  ARTIFACT_SPEC_MAX,
  ARTIFACT_TITLE_MAX,
  PIN_PAGE_ACTION_TYPE,
  hasLiveDataSource,
  type ArtifactDto,
  type PinPagePayload,
} from "@fuegolab/shared/artifacts";
import { and, eq } from "drizzle-orm";
import { Type } from "typebox";
import { artifacts } from "../db/schema";
import { buildDedupeKey } from "../hitl/dedupeKey";
import { HitlValidationError } from "../hitl/errors";
import { defineHitlHandler } from "../hitl/handlerTypes";
import { insertArtifact, serializeArtifact } from "./store";

/**
 * `pin_page`: l'agente propone che un widget diventi una pagina, la persona conferma.
 *
 * È **del core**, non di un plugin: un'app che dichiara `capabilities.ui` riceve questo
 * handler da `defineBackendApp`, senza scrivere una riga. Il plugin dichiara le sue
 * sorgenti (`ui.queries`) e disegna i suoi widget; il livello «pagina fissata» è del
 * prodotto, uguale per tutti (DESIGN.md → «Ciclo di vita degli artefatti»).
 *
 * Due rifiuti, nello stesso punto in cui si conferma:
 * - la spec deve contenere `Query(...)` (una pagina con numeri congelati mente al primo
 *   dato nuovo — la regola è nella skill `widget` e in DESIGN.md);
 * - titolo e spec non possono essere vuoti (il pannello mostrerebbe una riga senza nome).
 * Il controllo vive **anche** qui e non solo nel tool: la conferma arriva dal client, e il
 * payload può essere stato modificato dopo la proposta.
 */
export const PinPageSchema = Type.Object(
  {
    title: Type.String({ minLength: 1, maxLength: ARTIFACT_TITLE_MAX }),
    spec: Type.String({ minLength: 1, maxLength: ARTIFACT_SPEC_MAX }),
  },
  { additionalProperties: false },
);

/**
 * Identità della proposta: titolo + una **impronta** della spec.
 *
 * Non si può usare la spec intera come parte della chiave: verrebbe troncata a 200
 * caratteri e due widget diversi con la stessa testa finirebbero sulla stessa chiave
 * (una proposta legittima sparirebbe). L'hash è corto, stabile e senza ambiguità.
 */
export function pinPageDedupeKey(payload: {
  title?: string | null;
  spec?: string | null;
}): string | null {
  const spec = typeof payload.spec === "string" ? payload.spec : "";
  if (spec.trim().length === 0) return null;
  const impronta = createHash("sha256").update(spec).digest("hex").slice(0, 32);
  return buildDedupeKey(["pin-page", payload.title, impronta]);
}

/** Il messaggio d'errore che spiega come rimediare, non solo che è vietato. */
export const PIN_PAGE_NEEDS_QUERY =
  "Una pagina vive oltre questo turno: se i numeri sono scritti dentro la spec, il primo " +
  'dato nuovo la rende falsa. Riscrivila leggendo la sorgente, per esempio "dati = ' +
  'Query(\\"library\\", {})" e poi disegna da `dati` (conta con @Count, filtra con @Filter); ' +
  "le sorgenti disponibili sono quelle elencate nelle tue istruzioni.";

/**
 * Numeri **scritti dentro**: il difetto che la regola «leggi da Query» non vede.
 *
 * `hasLiveDataSource` controlla che ci sia una `Query(...)`, ma uno spec può averla **e**
 * mostrare cifre congelate accanto: `Query("stats")` + `MetricIndicatorInline("9", "letti")`.
 * Un KPI con un valore letterale è quasi sempre un numero copiato da un turno precedente.
 *
 * Il controllo è sui casi che contano davvero (le metriche e le serie dei grafici), non un
 * parser: un numero in un'etichetta o in un asse è legittimo.
 */
export function findFrozenNumbers(spec: string): string[] {
  const sospetti: string[] = [];
  const righe = spec.split("\n");
  for (const riga of righe) {
    const testo = riga.trim();
    if (!testo) continue;
    // MetricIndicatorInline("9", …) o MetricIndicatorInline(9, …): il valore è una costante.
    const metrica = /MetricIndicator\w*\s*\(\s*("\d[\d.,]*"|\d[\d.,]*)/.exec(testo);
    if (metrica) sospetti.push(testo.slice(0, 120));
    // Series("nome", [3, 6]) o Col("x", [1, 2, 3]): i dati di un grafico/tabella inline.
    const serie = /(Series|Col)\s*\(\s*"[^"]*"\s*,\s*\[\s*\d/.exec(testo);
    if (serie) sospetti.push(testo.slice(0, 120));
  }
  return sospetti;
}

function assertConfirmable(payload: PinPagePayload): void {
  if (payload.title.trim().length === 0) {
    throw new HitlValidationError("Serve un titolo per la pagina", {
      reason: "title vuoto",
    });
  }
  if (payload.spec.trim().length === 0) {
    throw new HitlValidationError("Serve la spec del widget da fissare", {
      reason: "spec vuota",
    });
  }
  if (!hasLiveDataSource(payload.spec)) {
    throw new HitlValidationError(
      `Una pagina deve leggere i dati, non contenerli: ${PIN_PAGE_NEEDS_QUERY}`,
      { reason: "spec senza Query(" },
    );
  }
  const congelati = findFrozenNumbers(payload.spec);
  if (congelati.length > 0) {
    throw new HitlValidationError(
      `Questa pagina ha numeri scritti dentro (${congelati[0]}): al primo dato nuovo sarebbero ` +
        "sbagliati. Leggi il valore dalla sorgente — per esempio `stats = Query(\"stats\", {})` e " +
        'poi `MetricIndicatorInline("" + stats.read, …)` — invece di copiarlo.',
      { reason: "valori congelati" },
    );
  }
}

export const pinPageHitlHandler = defineHitlHandler({
  payloadSchema: PinPageSchema,
  computeDedupeKey: pinPageDedupeKey,

  /**
   * Fase 1 (fuori transazione): le regole di contenuto. Restituisce il payload ripulito,
   * così il `commit` scrive esattamente ciò che è stato validato.
   */
  async plan(payload: PinPagePayload): Promise<PinPagePayload> {
    assertConfirmable(payload);
    return { title: payload.title.trim(), spec: payload.spec };
  },

  /**
   * Fase 2 (dentro la transazione HITL): una riga in `artifacts`, **idempotente**.
   *
   * Due conferme della stessa card sono già gestite dal motore (claim atomico + replay);
   * la ricerca qui copre l'altro caso: due proposte identiche confermate una dopo l'altra
   * devono lasciare **una** pagina, non due righe uguali nel pannello.
   */
  commit(tx, plan, ctx) {
    const payload = plan;
    const appId = ctx.action.appId;

    const existing = tx
      .select()
      .from(artifacts)
      .where(
        and(
          eq(artifacts.userId, ctx.userId),
          eq(artifacts.appId, appId),
          eq(artifacts.title, payload.title),
          eq(artifacts.spec, payload.spec),
        ),
      )
      .get();
    if (existing) return serializeArtifact(existing);

    const at = new Date();
    return insertArtifact(tx, {
      id: crypto.randomUUID(),
      userId: ctx.userId,
      appId,
      // Provenienza, non proprietà: la pagina resta se la chat sparisce.
      chatId: ctx.action.chatId,
      messageId: null,
      scope: "user",
      library: "chat",
      title: payload.title,
      spec: payload.spec,
      pinnedAt: at,
      updatedAt: at,
    });
  },
});

/** Il risultato salvato in `pending_actions.result_json`: l'artefatto creato. */
export type PinPageResult = ArtifactDto;

export { PIN_PAGE_ACTION_TYPE };
