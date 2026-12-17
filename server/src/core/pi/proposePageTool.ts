import type { Static } from "typebox";
import { Type } from "typebox";
import {
  ARTIFACT_SPEC_MAX,
  ARTIFACT_TITLE_MAX,
  PIN_PAGE_ACTION_TYPE,
  hasLiveDataSource,
  type PinPagePayload,
} from "@fuegolab/shared/artifacts";
import {
  findFrozenNumbers,
  pinPageDedupeKey,
  PIN_PAGE_NEEDS_QUERY,
} from "../artifacts/pinPage";
import { proposePendingAction, type HitlDatabase } from "../hitl/propose";
import type { CustomToolDefinition, ToolContext } from "../registry/types";

export const PROPOSE_PAGE_TOOL = "propose_page";

export const ProposePageParamsSchema = Type.Object(
  {
    title: Type.String({ minLength: 1, maxLength: ARTIFACT_TITLE_MAX }),
    spec: Type.String({ minLength: 1, maxLength: ARTIFACT_SPEC_MAX }),
  },
  { additionalProperties: false },
);

function textResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
    details: {},
  };
}

/**
 * `propose_page` — la proposta, mai la scrittura.
 *
 * Il tool c'è **per ogni app che dichiara `capabilities.ui`** e per nessun'altra: lo
 * aggiunge il core nel turno (`sessionHost.createSessionForTurn`), non il plugin. Il
 * plugin dichiara la superficie (`ui.library`, `ui.queries`) e il modello la compone;
 * il passaggio da widget a pagina fissata è del prodotto, uguale per tutti.
 *
 * Il prompt dell'agente su questo gesto è la `description`: una frase, quella che serve
 * quando il modello ha appena disegnato un widget e si chiede se vale come pagina. Il
 * resto lo sa già dalla skill `widget` («never propose a page whose spec has frozen
 * numbers»), e il rifiuto qui sotto glielo ripete con la via d'uscita.
 */
export function createProposePageTool(params: {
  ctx: ToolContext;
  database?: HitlDatabase;
}): CustomToolDefinition[] {
  const { ctx } = params;

  return [
    {
      name: PROPOSE_PAGE_TOOL,
      label: "Preparo la pagina...",
      description:
        "Propone di fissare un widget come pagina dell'app: resta nel pannello Artefatti anche dopo la chat. Non crea niente, la persona conferma. Usalo quando un widget merita di vivere fuori dalla conversazione; la spec deve leggere i dati da `Query(...)`, altrimenti la pagina invecchia al primo dato nuovo e la proposta viene rifiutata.",
      parameters: ProposePageParamsSchema,
      async execute(
        _toolCallId: string,
        args: Static<typeof ProposePageParamsSchema>,
      ) {
        const title = args.title.trim();
        const spec = args.spec;

        if (!title) {
          return textResult({
            status: "error",
            message:
              "Serve un titolo: è il nome con cui la pagina compare nel pannello Artefatti. Usa quello che l'utente sta cercando («Libreria», «Letture dell'anno»).",
          });
        }
        if (!spec.trim()) {
          return textResult({
            status: "error",
            message:
              "Serve la spec: è lo stesso blocco ```openui-lang del widget che hai appena disegnato, senza il recinto.",
          });
        }
        // La regola che ci siamo dati, applicata dove costa meno: prima della card.
        if (!hasLiveDataSource(spec)) {
          return textResult({
            status: "error",
            message: `Rifiutato: la spec non contiene \`Query(...)\`. ${PIN_PAGE_NEEDS_QUERY}`,
          });
        }
        // Avere una `Query` non basta: accanto ci possono essere cifre copiate da questo turno.
        const congelati = findFrozenNumbers(spec);
        if (congelati.length > 0) {
          return textResult({
            status: "error",
            message:
              "Rifiutato: questa pagina ha numeri scritti dentro invece di leggerli dalla " +
              `sorgente (${congelati[0]}). Al primo dato nuovo sarebbero sbagliati: leggi il ` +
              'valore da `Query(...)` e passalo alla metrica come stringa interpolata, ' +
              'per esempio `MetricIndicatorInline("" + stats.read, …)`.',
          });
        }

        const payload: PinPagePayload = { title, spec };
        const { action, deduplicated } = proposePendingAction(
          {
            userId: ctx.userId,

            // Ticket 174: la proposta nasce dell'istanza della chat e con l'autore del turno.

            instanceId: ctx.chatInstanceId ?? null,

            proposedBy: ctx.authorId ?? ctx.userId,
            appId: ctx.appId,
            chatId: ctx.chatId,
            turnId: ctx.turnId,
            actionType: PIN_PAGE_ACTION_TYPE,
            payload,
            dedupeKey: pinPageDedupeKey(payload),
          },
          params.database ? { database: params.database } : {},
        );

        // Una card sola per proposta: se è un doppione nello stesso turno il motore HITL
        // l'ha già deduplicato e non c'è niente di nuovo da annunciare.
        if (!deduplicated) ctx.emitHitlProposed(action);

        return textResult({
          status: "pending_user_confirmation",
          createdActionIds: [action.id],
          summary: deduplicated
            ? "La proposta era già in attesa in questo turno: nessuna card in più."
            : "Proposta inviata: la persona vede l'anteprima del widget e decide se fissarlo.",
        });
      },
    },
  ];
}
