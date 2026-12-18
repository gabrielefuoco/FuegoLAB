import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ArtifactDto } from "@fuegolab/shared/artifacts";
import type { ChatQueueSnapshot } from "@fuegolab/shared/queue";
import { frontendApps } from "@/apps/registry";
import {
  ANON_USER,
  artifactsKeys,
  chatKeys,
  useCurrentUserId,
  volatileQueryOptions,
} from "@/core/data";
import { t } from "@/core/i18n/strings.it";
import { readStoredAgent, readStoredInstance } from "@/core/layout/shell";
import { useToast } from "@/core/ui";
import { fetchChats, fetchQueue, queueKey, toggleQueue } from "./api";
import { CommandPalette } from "./CommandPalette";
import {
  activeAgentIdFor,
  activeChatIdFor,
  resolveAppRoute,
  type CommandApp,
  type CommandItem,
  type CommandSources,
} from "./commands";
import { runShellCommand } from "./bus";
import { onOpenCommandPalette } from "./bus";
import { useCommandHotkey } from "./useCommandHotkey";

/**
 * L'unico punto in cui la palette tocca il mondo: rotta, cache, rete, navigazione.
 *
 * Sta in `App.tsx`, **fuori** dalle app dei plugin: è per questo che funziona dal launcher
 * e da dentro un'app senza che nessuna app debba sapere che esiste. Le letture usano le
 * chiavi che esistono già (`chatKeys.chats`, `artifactsKeys.byApp`) e le rotte che esistono
 * già (`/apps/:id/chats`, `/chats/:id/queue`); le due azioni che vivono nel guscio
 * (`newChat`, impostazioni) passano dal bus, così è il guscio a eseguirle.
 */
export function CommandPaletteHost() {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const userId = useCurrentUserId();
  const autenticato = userId !== ANON_USER;

  const [open, setOpen] = useState(false);
  useCommandHotkey(autenticato, () => setOpen((valore) => !valore));

  // Apertura da un pulsante (touch): stesso ingresso della scorciatoia.
  useEffect(() => {
    if (!autenticato) return;
    return onOpenCommandPalette(() => setOpen(true));
  }, [autenticato]);

  // Cambio pagina: la palette non resta aperta sopra una rotta che non ha chiesto lei.
  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);

  const apps = useMemo<CommandApp[]>(
    () =>
      frontendApps.map((app) => ({
        id: app.id,
        name: app.name,
        tagline: app.tagline,
        basePath: app.basePath,
        agents: app.agents.map((agente) => ({
          id: agente.id,
          name: agente.name,
          description: agente.description,
        })),
      })),
    [],
  );

  const route = useMemo(
    () => resolveAppRoute(location.pathname, apps),
    [location.pathname, apps],
  );
  const app = route.app;
  const appId = app?.id ?? null;

  // La memoria dell'ultimo agente è la stessa della cornice (`localStorage`, per utente).
  const storedAgentId = useMemo(
    () => (appId && autenticato ? readStoredAgent(userId, appId) : null),
    [appId, autenticato, userId],
  );

  // La lista chat è in React Query (ticket 159, voce 4): stessa chiave e stessa lettura di
  // `ChatWorkspace` (`chat/chatListApi`), non una seconda copia da tenere allineata.
  const chatsQuery = useQuery({
    queryKey: chatKeys.chats(userId, appId ?? "nessuna", route.instanceId ?? null),
    queryFn: () => fetchChats(appId as string, route.instanceId ?? null),
    enabled: open && Boolean(appId),
    ...volatileQueryOptions,
  });
  const chats = chatsQuery.data ?? [];

  const agents = app?.agents ?? [];
  const multiAgent = agents.length > 1;
  const activeChat = chats.find((chat) => chat.id === route.chatId) ?? null;
  const agentId = app
    ? activeAgentIdFor({
        agents,
        routeAgentId: route.agentId,
        storedAgentId,
        activeChat,
      })
    : null;
  const activeChatId = app
    ? activeChatIdFor({
        routeChatId: route.chatId,
        chats,
        agentId,
        multiAgent,
      })
    : null;

  const queueQuery = useQuery({
    queryKey: queueKey(userId, activeChatId ?? "nessuna"),
    queryFn: () => fetchQueue(activeChatId as string),
    enabled: open && Boolean(activeChatId),
    ...volatileQueryOptions,
  });
  const queue: ChatQueueSnapshot | null = queueQuery.data ?? null;

  const sources = useMemo<CommandSources>(() => {
    // Gli artefatti si leggono **solo** se sono già in cache: la palette non deve far
    // partire una richiesta per un dato che nessuno ha ancora chiesto. Sono dell'istanza
    // (ticket 182): quella dell'URL, o l'ultima usata per l'app.
    const instanceId = appId
      ? (route.instanceId ?? readStoredInstance(userId, appId) ?? "")
      : "";
    const artifacts = appId
      ? (queryClient.getQueryData<ArtifactDto[]>(
          artifactsKeys.byInstance(userId, appId, instanceId),
        ) ?? [])
      : [];
    return {
      apps,
      currentAppId: appId,
      chats,
      routeChatId: route.chatId,
      routeAgentId: route.agentId,
      storedAgentId,
      artifacts,
      // Il guscio esiste dove esiste un'app: dal launcher e da `/routines` non c'è nessuno
      // che sappia eseguire «Nuova chat» o aprire le impostazioni.
      shellConnected: Boolean(app),
      queue: queue
        ? { chatId: queue.chatId, paused: queue.paused, waiting: queue.waiting }
        : null,
    };
  }, [
    apps,
    app,
    appId,
    route.instanceId,
    chats,
    queue,
    queryClient,
    route.agentId,
    route.chatId,
    storedAgentId,
    userId,
  ]);

  const esegui = useCallback(
    (item: CommandItem) => {
      setOpen(false);
      const { action } = item;
      if (action.type === "navigate") {
        navigate(action.to);
        return;
      }
      if (action.type === "shell") {
        runShellCommand(action.command);
        return;
      }
      // La coda: la rotta esistente fa il lavoro e restituisce la fotografia aggiornata.
      void toggleQueue(action.chatId, action.paused)
        .then((snapshot) => {
          queryClient.setQueryData(queueKey(userId, action.chatId), snapshot);
        })
        .catch(() => {
          showToast(t("chat.queueError"), "error");
        });
    },
    [navigate, queryClient, showToast, userId],
  );

  if (!autenticato) return null;

  return (
    <CommandPalette
      open={open}
      onClose={() => setOpen(false)}
      sources={sources}
      onSelect={esegui}
    />
  );
}
