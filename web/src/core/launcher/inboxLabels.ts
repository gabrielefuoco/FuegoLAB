import type { RoutineRunStatus } from "@fuegolab/shared/routine";
import { frontendApps } from "@/apps/registry";
import { t, type StringKey } from "@/core/i18n/strings.it";

/**
 * Le etichette dell'inbox del launcher (ticket 168): regole pure, senza React.
 *
 * Il launcher non conosce i domini — riceve `appId`/`agentId` dal server — ma deve poter
 * dire «Libri · Bibliotecario»: i nomi leggibili stanno nei manifest delle app, che il core
 * già conosce (`frontendApps`). Se un'app non è installata nel browser (o l'agente non c'è
 * più) si mostra l'identificativo: meglio un id che una riga vuota.
 */

interface AppLike {
  id: string;
  name: string;
  basePath: string;
  agents: readonly { id: string; name: string }[];
}

export function appAgentLabel(
  appId: string,
  agentId: string,
  apps: readonly AppLike[] = frontendApps,
): string {
  const app = apps.find((candidate) => candidate.id === appId);
  const agent = app?.agents.find((candidate) => candidate.id === agentId);
  if (app && agent) return `${app.name} · ${agent.name}`;
  if (app) return `${app.name} · ${agentId}`;
  return `${appId} · ${agentId}`;
}

/**
 * La rotta della chat a cui appartiene un'azione (`/books/chat/<id>`): è la forma che la
 * cornice legge nell'URL, quindi «Apri la chat» porta esattamente lì.
 */
export function chatPathFor(
  appId: string,
  chatId: string,
  apps: readonly AppLike[] = frontendApps,
): string {
  const basePath =
    apps.find((candidate) => candidate.id === appId)?.basePath ?? `/${appId}`;
  return `${basePath.replace(/\/+$/, "")}/chat/${chatId}`;
}

const RUN_STATUS_KEY: Record<RoutineRunStatus, StringKey> = {
  queued: "routines.runStatusQueued",
  running: "routines.runStatusRunning",
  completed: "routines.runStatusCompleted",
  failed: "routines.runStatusFailed",
  cancelled: "routines.runStatusCancelled",
  skipped: "routines.runStatusSkipped",
};

export function routineStatusLabel(status: RoutineRunStatus): string {
  return t(RUN_STATUS_KEY[status]);
}

/**
 * Il motivo del run: il messaggio se c'è, altrimenti il codice. `null` quando è filato
 * liscio — una riga «completato» non deve portarsi dietro un trattino.
 */
export function routineReason(run: {
  errorCode: string | null;
  errorMessage: string | null;
}): string | null {
  const message = run.errorMessage?.trim();
  if (message) return message;
  const code = run.errorCode?.trim();
  return code ? code : null;
}

/** Quando: stessa forma della pagina Routine, così lo stesso run si legge uguale altrove. */
export function formatInboxWhen(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("it-IT", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}
