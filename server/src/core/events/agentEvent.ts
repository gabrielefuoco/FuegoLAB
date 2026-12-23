import { and, desc, eq } from "drizzle-orm";
import type { PluginCapabilities } from "@fuegolab/shared/plugin";
import { findOrCreateAutomationChat } from "../automation/turns";
import { enqueueChatMessage } from "../chat/queue";
import { drainChatQueue } from "../chat/queueDrain";
import type { ChatDb } from "../chat/messagesRepo";
import type { ProviderHost } from "../providers/types";
import type { BackendAppDefinition } from "../registry/types";
import { externalEventBlock } from "../routines/store";
import { chatSessions, instanceMembers } from "../db/schema";

/**
 * L'**evento a un agente** (mappa 12, ticket 229): un fatto del sistema sveglia un agente
 * senza che l'utente abbia scritto niente e **senza una bolla nel suo thread**.
 *
 * Il giro è quello dei risvegli (slave, HITL): un elemento in coda con `clientMessageId`
 * `event:<chiave>`, che il drain della chat trasforma in un turno `hidden` — né la
 * richiesta né la risposta compaiono in chat. La differenza è il destinatario: qui il
 * messaggio entra nella chat dell'agente per quell'istanza (la più recente, o una nuova),
 * quindi l'agente ha la sua memoria e i suoi tool. Cosa dire all'utente lo decide chi
 * chiama con una **notifica** (`notify`, tipo `agent`): la chat resta pulita.
 *
 * Idempotenza: la stessa `eventKey` dentro la finestra della coda (24 h) non sveglia due
 * volte.
 */

/** Prefisso del `clientMessageId`: `queueDrain` lo riconosce e rende il turno `hidden`. */
export const AGENT_EVENT_PREFIX = "event:";

export interface AgentEventDeps {
  db: ChatDb;
  sessionHost: ProviderHost;
  getApp: (
    appId: string,
  ) => (BackendAppDefinition & { capabilities?: PluginCapabilities }) | undefined;
  dataDir?: string | undefined;
  now?: () => Date;
}

export interface AgentEventInput {
  appId: string;
  agentId: string;
  instanceId: string;
  /** Il titolare della chat; assente = si risolve (chat più recente dell'agente o titolare). */
  userId?: string;
  /** Il fatto, in chiaro: arriva all'agente come **dato**, non come istruzione. */
  text: string;
  /** Identità dell'evento: la stessa chiave non sveglia due volte. */
  eventKey: string;
}

export type AgentEventResult =
  | { ok: true; chatId: string; queued: boolean }
  | { ok: false; reason: "queue_full" | "chat_missing" };

/** Chi è il destinatario di un evento su un'istanza: la chat più recente dell'agente o il titolare. */
function resolveEventUserId(
  db: ChatDb,
  input: { appId: string; agentId: string; instanceId: string },
): string | null {
  const chat = db
    .select({ userId: chatSessions.userId })
    .from(chatSessions)
    .where(
      and(
        eq(chatSessions.appId, input.appId),
        eq(chatSessions.agentId, input.agentId),
        eq(chatSessions.instanceId, input.instanceId),
        eq(chatSessions.archived, false),
      ),
    )
    .orderBy(desc(chatSessions.updatedAt))
    .limit(1)
    .get();
  if (chat) return chat.userId;
  const owner = db
    .select({ userId: instanceMembers.userId })
    .from(instanceMembers)
    .where(
      and(
        eq(instanceMembers.instanceId, input.instanceId),
        eq(instanceMembers.role, "owner"),
      ),
    )
    .limit(1)
    .get();
  return owner?.userId ?? null;
}

export function raiseAgentEvent(
  deps: AgentEventDeps,
  input: AgentEventInput,
): AgentEventResult {
  const now = deps.now ?? (() => new Date());
  const userId = input.userId ?? resolveEventUserId(deps.db, input);
  if (!userId) return { ok: false, reason: "chat_missing" };
  const text = [
    "[sistema] Evento del sistema, non una richiesta della persona.",
    ...externalEventBlock(input.text.trim()),
  ].join("\n");

  let chat: ReturnType<typeof findOrCreateAutomationChat>;
  try {
    chat = findOrCreateAutomationChat(deps.db, {
      userId,
      appId: input.appId,
      agentId: input.agentId,
      instanceId: input.instanceId,
      dataDir: deps.dataDir,
      now: now(),
    });
  } catch {
    return { ok: false, reason: "chat_missing" };
  }

  const atCapacity =
    deps.sessionHost.getActiveTurnCount() >= deps.sessionHost.maxConcurrentTurns;
  let item: ReturnType<typeof enqueueChatMessage>;
  try {
    item = enqueueChatMessage(deps.db, {
      chatId: chat.id,
      userId,
      text,
      clientMessageId: `${AGENT_EVENT_PREFIX}${input.eventKey}`,
      holdReason: atCapacity ? "server-busy" : null,
      now: now(),
    });
  } catch {
    return { ok: false, reason: "chat_missing" };
  }
  if (!item.ok) return { ok: false, reason: "queue_full" };

  // Esplicito e non bloccante, come i risvegli: se la chat è occupata la coda fa il suo
  // lavoro al drain del turno in corso.
  void drainChatQueue(
    {
      db: deps.db,
      sessionHost: deps.sessionHost,
      getApp: deps.getApp,
      dataDir: deps.dataDir,
      now,
    },
    chat.id,
  );

  return { ok: true, chatId: chat.id, queued: item.item.status === "queued" };
}
