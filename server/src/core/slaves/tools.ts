import { Type } from "typebox";
import type {
  BackendAgentDefinition,
  BackendAppDefinition,
  CustomToolDefinition,
  ToolContext,
} from "../registry/types";
import type { AgentToolPolicySpec } from "../pi/toolPolicy";
import {
  SLAVE_ANSWER_TOOL,
  SLAVE_ASK_TOOL,
  SLAVE_CHECK_TOOL,
  SLAVE_DONE_TOOL,
  SLAVE_MASTER_TOOL_LABELS,
  SLAVE_MASTER_TOOL_NAMES,
  SLAVE_NOTE_TOOL,
  SLAVE_PROGRESS_TOOL,
  SLAVE_RELEASE_TOOL,
  SLAVE_SHOW_TOOL,
  SLAVE_SPAWN_TOOL,
  SLAVE_WAIT_TOOL,
  SLAVE_WORKER_TOOL_LABELS,
} from "./protocol";
import type { MasterRef, SlaveRun, SlaveService } from "./service";

/**
 * I tool degli **slave in background** (ticket 216), in due famiglie:
 *
 * - **master** (`slave_spawn`, `slave_check`, `slave_wait`, `slave_show`, `slave_answer`,
 *   `slave_release`): tool del Core, concessi per-agente dalla tool policy
 *   (`policy.slaveTools`). Un agente senza dichiarazione non li ha proprio.
 * - **worker** (`slave_done`, `slave_progress`, `slave_note`, `slave_ask`): li ha solo la
 *   sessione dello slave, derivata dal master senza i tool master (niente ricorsione).
 *
 * Il servizio è generico: qui non c'è nulla di un plugin né di un dominio.
 */

function text(value: string) {
  return {
    content: [{ type: "text" as const, text: value }],
    details: {},
  };
}

export interface SlaveToolDeps {
  service: SlaveService;
}

const SpawnParams = Type.Object({
  name: Type.String({
    description:
      "Nome breve e unico dello slave (lettere, numeri, punto, trattino, underscore; max 40).",
  }),
  brief: Type.String({
    description:
      "Il brief completo: obiettivo, risorse/regole da leggere, cosa restituire. Deve reggersi da solo.",
  }),
  agent: Type.Optional(
    Type.String({
      description:
        'Agente dello slave: "pi" (sessione Pi isolata, default) oppure "agy" (CLI Antigravity one-shot: processo `agy` nel workspace, consuma l\'abbonamento Antigravity e non i token del provider).',
    }),
  ),
  effort: Type.Optional(
    Type.String({
      description:
        'Sforzo dello slave, default "low". Per pi: "off" | "low" | "medium" | "high" (thinkingLevel). Per agy: "none" | "low" | "medium" | "high" | "xhigh" | "max" (--effort).',
    }),
  ),
});

const WaitParams = Type.Object({
  name: Type.Optional(
    Type.String({ description: "Nome dello slave da cui aspettare notizie." }),
  ),
  all: Type.Optional(
    Type.Boolean({ description: "Aspetta notizie da qualsiasi slave (default se manca `name`)." }),
  ),
  timeout_ms: Type.Optional(
    Type.Number({ description: "Quanto aspettare al massimo, in millisecondi (default 30000)." }),
  ),
});

/** I tool del **master**: delega, mailbox, attesa, report, risposta, rilascio. */
export function createSlaveMasterTools(
  ctx: ToolContext,
  service: SlaveService,
): CustomToolDefinition[] {
  const masterRef = (): MasterRef => ({
    userId: ctx.userId,
    appId: ctx.appId,
    agentId: ctx.agentId,
    chatId: ctx.chatId,
    turnId: ctx.turnId,
  });

  return [
    {
      name: SLAVE_SPAWN_TOOL,
      label: SLAVE_MASTER_TOOL_LABELS[SLAVE_SPAWN_TOOL]!,
      description: [
        "Lancia uno slave in background. Con agent \"pi\" è una sessione Pi isolata che eredita i tuoi tool (tranne",
        "questi tool slave), il tuo workspace e le tue skill; con agent \"agy\" è il CLI Antigravity one-shot",
        "(`agy -p` nel workspace, abbonamento Antigravity, niente domande interattive: eventuali dubbi vanno nel report).",
        "Il tuo turno può chiudersi: quando lo slave finisce (slave_done per pi, report scritto per agy) o ti fa una",
        "domanda (solo pi) ricevi un messaggio qui in chat.",
        "Il brief deve reggersi da solo; il report va in `slaves/<runId>.md` (formato a tua scelta,",
        "es. blocco YAML finale). Limiti: al massimo 4 slave in parallelo (pi e agy insieme), niente ricorsione.",
      ].join(" "),
      parameters: SpawnParams,
      async execute(
        _toolCallId: string,
        params: { name: string; brief: string; agent?: string; effort?: string },
      ) {
        const result = await service.spawn(masterRef(), params);
        return text(result.text);
      },
    },
    {
      name: SLAVE_CHECK_TOOL,
      label: SLAVE_MASTER_TOOL_LABELS[SLAVE_CHECK_TOOL]!,
      description:
        "Drena la mailbox degli slave di questa chat: restituisce e rimuove i messaggi non letti (progress, note, domande, esiti).",
      parameters: Type.Object({}),
      async execute() {
        return text(service.check(masterRef()));
      },
    },
    {
      name: SLAVE_WAIT_TOOL,
      label: SLAVE_MASTER_TOOL_LABELS[SLAVE_WAIT_TOOL]!,
      description: [
        "Blocca UNA volta, non in un loop: aspetta la prossima notizia da uno slave (o da uno",
        "qualsiasi, con all) fino al timeout e poi ritorna. Se c'è già un messaggio non letto",
        "ritorna subito. Il messaggio resta in mailbox: usa slave_check per drenarla.",
      ].join(" "),
      parameters: WaitParams,
      async execute(
        _toolCallId: string,
        params: { name?: string; all?: boolean; timeout_ms?: number },
      ) {
        return text(
          await service.wait(masterRef(), {
            name: params.name,
            all: params.all,
            timeoutMs: params.timeout_ms,
          }),
        );
      },
    },
    {
      name: SLAVE_SHOW_TOOL,
      label: SLAVE_MASTER_TOOL_LABELS[SLAVE_SHOW_TOOL]!,
      description:
        "Stato, brief, domanda in sospeso e report completo di uno slave (il report è `slaves/<runId>.md` nel workspace).",
      parameters: Type.Object({
        name: Type.String({ description: "Nome dello slave." }),
      }),
      async execute(_toolCallId: string, params: { name: string }) {
        return text(service.show(masterRef(), params.name.trim()));
      },
    },
    {
      name: SLAVE_ANSWER_TOOL,
      label: SLAVE_MASTER_TOOL_LABELS[SLAVE_ANSWER_TOOL]!,
      description:
        "Risponde alla domanda in sospeso di uno slave (slave_ask): lo slave riprende il lavoro in background.",
      parameters: Type.Object({
        name: Type.String({ description: "Nome dello slave che ha fatto la domanda." }),
        text: Type.String({ description: "La risposta per lo slave." }),
      }),
      async execute(_toolCallId: string, params: { name: string; text: string }) {
        return text(service.answer(masterRef(), params.name.trim(), params.text));
      },
    },
    {
      name: SLAVE_RELEASE_TOOL,
      label: SLAVE_MASTER_TOOL_LABELS[SLAVE_RELEASE_TOOL]!,
      description:
        "Rilascia uno slave: libera lo slot (se era ancora al lavoro, interrompe la sessione). Il report resta nel workspace.",
      parameters: Type.Object({
        name: Type.String({ description: "Nome dello slave." }),
      }),
      async execute(_toolCallId: string, params: { name: string }) {
        return text(await service.release(masterRef(), params.name.trim()));
      },
    },
  ] as CustomToolDefinition[];
}

/**
 * I tool del **worker**: li ha solo la sessione dello slave. `slave_done` chiude (una volta
 * sola) e risveglia il master; `slave_progress`/`slave_note` scrivono in mailbox senza
 * svegliare nessuno; `slave_ask` fa una domanda e mette lo slave in attesa di risposta.
 */
export function createSlaveWorkerTools(
  run: SlaveRun,
  service: SlaveService,
): CustomToolDefinition[] {
  return [
    {
      name: SLAVE_DONE_TOOL,
      label: SLAVE_WORKER_TOOL_LABELS[SLAVE_DONE_TOOL]!,
      description: [
        "Chiude lo slave (una volta sola) e risveglia il master. `outcome` è l'esito",
        '("succeeded" o "failed"); `body` è la sintesi in una riga per il messaggio di risveglio.',
        "Il report completo va scritto in `" + run.reportRelPath + "` (se manca, il Core lo scrive dal body).",
      ].join(" "),
      parameters: Type.Object({
        outcome: Type.Union([Type.Literal("succeeded"), Type.Literal("failed")]),
        body: Type.String({
          description: "Sintesi in una riga dell'esito (non il report completo).",
        }),
      }),
      async execute(
        _toolCallId: string,
        params: { outcome: string; body: string },
      ) {
        return text(service.done(run, params.outcome, params.body ?? ""));
      },
    },
    {
      name: SLAVE_PROGRESS_TOOL,
      label: SLAVE_WORKER_TOOL_LABELS[SLAVE_PROGRESS_TOOL]!,
      description:
        "Segna un progresso silenzioso (finisce in mailbox, non sveglia il master).",
      parameters: Type.Object({
        message: Type.String({ description: "Cosa hai fatto finora, in una riga." }),
      }),
      async execute(_toolCallId: string, params: { message: string }) {
        service.progress(run, params.message ?? "");
        return text("Progresso registrato.");
      },
    },
    {
      name: SLAVE_NOTE_TOOL,
      label: SLAVE_WORKER_TOOL_LABELS[SLAVE_NOTE_TOOL]!,
      description:
        "Manda una nota al master (finisce in mailbox, non sveglia il master). Per una domanda usa slave_ask.",
      parameters: Type.Object({
        text: Type.String({ description: "Il messaggio per il master." }),
      }),
      async execute(_toolCallId: string, params: { text: string }) {
        service.note(run, params.text ?? "");
        return text("Nota inviata al master.");
      },
    },
    {
      name: SLAVE_ASK_TOOL,
      label: SLAVE_WORKER_TOOL_LABELS[SLAVE_ASK_TOOL]!,
      description: [
        "Fai una domanda al master e fermati: il master viene risvegliato e ti risponderà con",
        "slave_answer; poi riprenderai da qui. Usala solo se sei bloccato davvero.",
      ].join(" "),
      parameters: Type.Object({
        question: Type.String({ description: "La domanda per il master." }),
        options: Type.Optional(
          Type.Array(Type.String(), { description: "Opzioni brevi tra cui scegliere (facoltative)." }),
        ),
      }),
      async execute(
        _toolCallId: string,
        params: { question: string; options?: string[] },
      ) {
        return text(service.ask(run, params.question ?? "", params.options ?? []));
      },
    },
  ] as CustomToolDefinition[];
}

/**
 * Monta i tool slave sugli agenti che li **dichiarano** (`policy.slaveTools === true`):
 * «un agente li ha solo se dichiarati» (ticket 216). Gli altri restano com'erano.
 *
 * Come `withWaitTools`, se l'agente ha un'allowlist (`toolNames`) i nomi si aggiungono lì,
 * altrimenti l'adapter non li attiverebbe; la differenza è che qui **non** si montano su
 * tutti: il permesso di delegare è del singolo agente.
 */
export function withSlaveTools(
  app: BackendAppDefinition,
  deps: SlaveToolDeps,
): BackendAppDefinition {
  const agents: Record<string, BackendAgentDefinition> = {};
  for (const [id, agent] of Object.entries(app.agents)) {
    const spec = (agent as BackendAgentDefinition & { policy?: AgentToolPolicySpec }).policy;
    if (spec?.slaveTools !== true) {
      agents[id] = agent;
      continue;
    }
    const withAllowlist = agent as BackendAgentDefinition & { toolNames?: string[] };
    agents[id] = {
      ...agent,
      createTools: (ctx) => [
        ...agent.createTools(ctx),
        ...createSlaveMasterTools(ctx, deps.service),
      ],
      toolLabels: { ...(agent.toolLabels ?? {}), ...SLAVE_MASTER_TOOL_LABELS },
      ...(withAllowlist.toolNames
        ? {
            toolNames: [
              ...new Set([...withAllowlist.toolNames, ...SLAVE_MASTER_TOOL_NAMES]),
            ],
          }
        : {}),
    } as BackendAgentDefinition;
  }
  return { ...app, agents };
}
