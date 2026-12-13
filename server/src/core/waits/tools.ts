import { Type } from "typebox";
import type { ChatDb } from "../chat/messagesRepo";
import { db as defaultDb } from "../db/client";
import type {
  BackendAgentDefinition,
  BackendAppDefinition,
  CustomToolDefinition,
  ToolContext,
} from "../registry/types";
import {
  MAX_OPEN_WAITS,
  MAX_WAIT_NOTE_CHARS,
  agentRoutineIds,
  closeWait,
  countOpenWaits,
  listOpenWaits,
  openWait,
  waitRoutineExists,
  type AgentWaitRow,
} from "./store";

/**
 * I tre tool delle attese (ticket 154), montati su **ogni** agente.
 *
 * `await_event` non è «aspetto dentro il turno»: il turno deve finire davvero, perché solo
 * così il provider considera il lavoro fatto (in Pi: `agent_settled` chiude il turno). Per
 * questo il tool apre una riga e restituisce al modello **l'id in chiaro** con l'istruzione
 * di chiudere il turno citandolo: l'utente lo copia, e il run che porta l'evento lo nomina.
 *
 * Vive nel Core e non in un plugin: le attese sono di tutti gli agenti, come `read` e
 * `deliver_file`. Il montaggio passa da `createTools` dell'agente (vedi `withWaitTools`),
 * che è il punto in cui l'adapter costruisce la superficie dei tool.
 */
export const AWAIT_EVENT_TOOL = "await_event";
export const LIST_WAITS_TOOL = "list_waits";
export const CLOSE_WAIT_TOOL = "close_wait";

export const WAIT_TOOL_NAMES = [
  AWAIT_EVENT_TOOL,
  LIST_WAITS_TOOL,
  CLOSE_WAIT_TOOL,
] as const;

/** Le etichette della UI (le stesse che un plugin dichiara in `toolLabels`). */
export const WAIT_TOOL_LABELS: Record<string, string> = {
  [AWAIT_EVENT_TOOL]: "Mi metto in attesa...",
  [LIST_WAITS_TOOL]: "Leggo le attese...",
  [CLOSE_WAIT_TOOL]: "Chiudo un'attesa...",
};

export interface WaitToolDeps {
  db?: ChatDb;
  now?: () => Date;
}

const AwaitEventParams = Type.Object({
  note: Type.String({
    maxLength: MAX_WAIT_NOTE_CHARS,
    description:
      "Cosa stai aspettando, in una frase per l'utente (es. «la build del sito»). Finisce nella chat: nessun segreto.",
  }),
  routine_id: Type.Optional(
    Type.String({
      description:
        "Id della routine che porterà l'evento. Se lo ometti, la sveglia qualunque routine dell'agente.",
    }),
  ),
});

const CloseWaitParams = Type.Object({
  id: Type.String({ description: "Id dell'attesa (quello che hai mostrato all'utente)" }),
});

function text(value: string) {
  return {
    content: [{ type: "text" as const, text: value }],
    details: {},
  };
}

/** Riga compatta di un'attesa, per `list_waits` e per l'errore del tetto. */
function waitLine(wait: AgentWaitRow): string {
  const routine = wait.routineId ? `routine ${wait.routineId}` : "qualsiasi routine";
  return `- ${wait.id} — «${wait.note}» (${routine}, aperta ${wait.openedAt.toISOString()})`;
}

export function createWaitTools(
  ctx: ToolContext,
  deps: WaitToolDeps = {},
): CustomToolDefinition[] {
  const db = deps.db ?? defaultDb;
  const now = deps.now ?? (() => new Date());

  const openOfAgent = () =>
    listOpenWaits(db, {
      userId: ctx.userId,
      appId: ctx.appId,
      agentId: ctx.agentId,
    });

  return [
    {
      name: AWAIT_EVENT_TOOL,
      label: WAIT_TOOL_LABELS[AWAIT_EVENT_TOOL]!,
      description: [
        "Dichiara che stai aspettando un evento esterno (un import, un sync, una build, un webhook)",
        "e CHIUDI il turno: un turno dura al massimo 90 secondi, quindi aspettare dentro il turno",
        "lo fa morire. Apri l'attesa, mostra all'utente l'id che ricevi, e fermati: quando l'evento",
        "arriva ricevi un turno nuovo in questa chat, con la richiesta di adesso e la tua nota.",
        "Non usarla per lavoro che puoi fare in questo turno.",
      ].join(" "),
      parameters: AwaitEventParams,
      async execute(
        _toolCallId: string,
        params: { note: string; routine_id?: string },
      ) {
        const note = params.note.trim();
        if (!note) {
          return text(
            "Nota mancante: scrivi in `note` cosa stai aspettando (una frase, senza segreti).",
          );
        }
        if (note.length > MAX_WAIT_NOTE_CHARS) {
          return text(
            `Nota troppo lunga: ${note.length} caratteri, il massimo è ${MAX_WAIT_NOTE_CHARS}.`,
          );
        }

        const routines = agentRoutineIds(db, {
          userId: ctx.userId,
          appId: ctx.appId,
          agentId: ctx.agentId,
        });

        // Chi non ha nessuno che lo svegli non apre l'attesa: senza una routine il tuo
        // «ti avviso» non ha un meccanismo, e l'utente resta con un fantasma.
        if (routines.length === 0) {
          return text(
            "Nessuna routine: nessuno può svegliarti, quindi l'attesa non si apre. " +
              "Chiedi all'utente di creare una routine per questo evento (pagina /routines), " +
              "oppure finisci il lavoro in questo turno.",
          );
        }

        if (params.routine_id !== undefined) {
          const routineId = params.routine_id.trim();
          if (!routineId) {
            return text("`routine_id` vuoto: ometti il campo oppure passa l'id di una routine.");
          }
          if (
            !waitRoutineExists(db, {
              routineId,
              userId: ctx.userId,
              appId: ctx.appId,
              agentId: ctx.agentId,
            })
          ) {
            return text(
              `Routine \`${routineId}\` inesistente per questo agente. Le tue routine: ${
                routines.join(", ") || "nessuna"
              }.`,
            );
          }
        }

        const opened = openWait(db, {
          id: crypto.randomUUID(),
          userId: ctx.userId,
          appId: ctx.appId,
          agentId: ctx.agentId,
          chatId: ctx.chatId,
          openedTurnId: ctx.turnId,
          note,
          routineId: params.routine_id?.trim() ?? null,
          now: now(),
        });

        if (!opened.ok) {
          // Il tetto dice **quante** sono aperte e **quali**: un errore che obbliga a una
          // seconda chiamata per capire cosa chiudere è un errore a metà.
          const open = openOfAgent();
          return text(
            [
              `Impossibile aprire l'attesa: ne hai già ${opened.open} aperte (massimo ${MAX_OPEN_WAITS}).`,
              "Chiudine una con `close_wait(id)` — per esempio quella di un evento che non aspetti più — e riprova.",
              "",
              "Attese aperte:",
              ...open.map(waitLine),
            ].join("\n"),
          );
        }

        return text(
          [
            `Attesa aperta: ${opened.wait.id}`,
            `Cosa aspetti: ${note}`,
            "",
            "CHIUDI IL TURNO ADESSO. Non aspettare e non chiamare altri tool: rispondi all'utente",
            `con un messaggio breve che contiene l'id \`${opened.wait.id}\` in chiaro e digli che`,
            "riprenderai da qui quando l'evento arriva. Se ti serve sapere su cosa sei in attesa,",
            "abbiamo `list_waits`.",
          ].join("\n"),
        );
      },
    },
    {
      name: LIST_WAITS_TOOL,
      label: WAIT_TOOL_LABELS[LIST_WAITS_TOOL]!,
      description:
        "Elenca le attese aperte di questo agente: id, cosa aspetti e da quando. È la prima cosa da guardare quando l'utente chiede «allora?».",
      parameters: Type.Object({}),
      async execute() {
        const open = openOfAgent();
        if (open.length === 0) {
          return text("Nessuna attesa aperta: non stai aspettando niente.");
        }
        return text(
          [`${open.length} attese aperte:`, ...open.map(waitLine)].join("\n"),
        );
      },
    },
    {
      name: CLOSE_WAIT_TOOL,
      label: WAIT_TOOL_LABELS[CLOSE_WAIT_TOOL]!,
      description:
        "Chiude un'attesa aperta che non serve più (l'evento non arriverà, o è arrivato per un'altra via). Non cancella la riga: la marca chiusa.",
      parameters: CloseWaitParams,
      async execute(_toolCallId: string, params: { id: string }) {
        const id = params.id.trim();
        const wait = listOpenWaits(db, {
          userId: ctx.userId,
          appId: ctx.appId,
          agentId: ctx.agentId,
        }).find((row) => row.id === id);

        if (!wait) {
          return text(
            `Attesa \`${id}\` non trovata tra quelle aperte: usa \`list_waits\` per vedere gli id.`,
          );
        }

        closeWait(db, { id, reason: "closed_by_agent", now: now() });
        return text(
          [
            `Attesa ${id} chiusa («${wait.note}»).`,
            `Ne restano ${countOpenWaits(db, {
              userId: ctx.userId,
              appId: ctx.appId,
              agentId: ctx.agentId,
            })} aperte.`,
          ].join(" "),
        );
      },
    },
  ] as CustomToolDefinition[];
}

/**
 * Monta i tool delle attese su **tutti** gli agenti di un'app.
 *
 * Perché qui e non nell'adapter: `providers/**` è il confine appena rifattorizzato (ticket
 * 155) e non conosce il dominio; `createTools` dell'agente è invece il punto in cui il Core
 * compone la superficie dei tool. Se l'agente dichiara `toolNames` (allowlist esplicita), i
 * tre nomi vanno aggiunti anche lì, altrimenti l'adapter — che interseca i due elenchi —
 * non li attiverebbe.
 */
export function withWaitTools(
  app: BackendAppDefinition,
  deps: WaitToolDeps = {},
): BackendAppDefinition {
  const agents: Record<string, BackendAgentDefinition> = {};
  for (const [id, agent] of Object.entries(app.agents)) {
    const withAllowlist = agent as BackendAgentDefinition & {
      toolNames?: string[];
    };
    agents[id] = {
      ...agent,
      createTools: (ctx) => [...agent.createTools(ctx), ...createWaitTools(ctx, deps)],
      toolLabels: { ...(agent.toolLabels ?? {}), ...WAIT_TOOL_LABELS },
      ...(withAllowlist.toolNames
        ? {
            toolNames: [
              ...new Set([
                ...withAllowlist.toolNames,
                ...WAIT_TOOL_NAMES,
              ]),
            ],
          }
        : {}),
    } as BackendAgentDefinition;
  }
  return { ...app, agents };
}

