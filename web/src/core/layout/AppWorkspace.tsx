import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ComponentType, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { Maximize2, MessageSquare, Minimize2, PanelLeftOpen, Pin, X } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { ChatWorkspace } from "@/core/chat/ChatWorkspace";
import type { ChatHeaderControls, ChatShellSnapshot, ChatWorkspaceProps } from "@/core/chat/types";
import { useAuth } from "@/core/auth/AuthContext";
import { t } from "@/core/i18n/strings.it";
import { BottomTab, IconButton, SegmentedControl, Tooltip, cn, useChangedAfterMount } from "@/core/ui";
import { useArtifactsQuery, useArtifactMutations } from "@/core/artifacts/queries";
import { ArtifactsSurface } from "@/core/artifacts/ArtifactsSurface";
import { coreHitlRenderers } from "@/core/hitl/renderers";
import { onShellCommand } from "@/core/command/bus";
import { buildPresenceBeat, usePresenceHeartbeat } from "@/core/presence";
import { useSurfaceRefresh } from "@/core/data";
import { buildToolProvider } from "@/core/widgets/toolProvider";
import { preloadWidgetsQuietly, shouldPreloadWidgets } from "@/core/widgets/preload";
import { WidgetSourcesProvider } from "@/core/widgets/SourcesContext";
import { resolveUi } from "@fuegolab/shared/plugin";
import { AppSidebar } from "./AppSidebar";
import { FilePage } from "./FilePage";
import { SettingsDialog } from "./SettingsDialog";
import { InstancesEmptyState, InstancesLoadingState } from "./InstancesEmptyState";
import { CreateInstanceDialog, useCreateInstance, useInstancesQuery } from "@/core/instances";
import {
  PANEL_MAX,
  PANEL_MIN,
  activePanel,
  agentRailVisible,
  SIDEBAR_WIDTH,
  instanceAgents,
  instancePhase,
  instanceRailVisible,
  pickActiveInstanceId,
  readStoredInstance,
  writeStoredInstance,
  resolvePanelLayout,
  panelSegment,
  panelSlugs,
  parseShellPath,
  pickActiveAgentId,
  shellPath,
  subPath,
} from "./shell";
import type { InstancePhase, ShellPrefs, ShellRoute, ShellSurface } from "./shell";
import { readShellPrefs, readStoredAgent, writeShellPrefs, writeStoredAgent } from "./shell";
import type { FrontendAppManifest } from "@/core/registry/types";

/** Una linguetta dentro il pannello laterale (es. Allenamento · Dieta · Storico). */
export interface AppWorkspaceTab {
  id: string;
  label: string;
  icon?: ReactNode;
  badge?: ReactNode;
}

export interface AppWorkspacePanel {
  /** Etichetta del pannello: compare nella pillola e nella sua testata. */
  label: string;
  count?: number;
  /** Linguette interne al pannello. Se assenti il contenuto è unico. */
  tabs?: AppWorkspaceTab[];
  activeTab?: string;
  onSelectTab?: (id: string) => void;
  content: ReactNode;
}

/**
 * Ciò che le app possono comandare della cornice. È un sottoinsieme di quello che la
 * cornice sa: `Libri` chiude il pannello quando manda un prompt in chat, e nient'altro.
 */
export interface WorkspacePanelState {
  open: boolean;
  width: number;
  maxWidth: number;
  fullscreen: boolean;
  openPanel: () => void;
  close: () => void;
  toggle: () => void;
  setWidth: (px: number) => void;
  setFullscreen: (value: boolean) => void;
  toggleFullscreen: () => void;
}

export interface AppWorkspaceProps {
  manifest: FrontendAppManifest;
  panel?: AppWorkspacePanel;
  hitlRenderers: ChatWorkspaceProps["hitlRenderers"];
  pendingDraft?: ChatWorkspaceProps["pendingDraft"];
  onActionsCommitted?: ChatWorkspaceProps["onActionsCommitted"];
  onNewChat?: () => void;
  /** Contenuti fuori dalla cornice (fogli, dialoghi) resi accanto a tutto il resto. */
  overlay?: ReactNode;
  /** Riceve lo stato del pannello: serve per aprirlo/chiuderlo da fuori. */
  panelStateRef?: { current: WorkspacePanelState | null };
}

const SNAPSHOT_INIZIALE: ChatShellSnapshot = {
  chats: [],
  activeChatId: null,
  streamingChatId: null,
};

/**
 * La cornice comune a tutte le app (13/12/2026).
 *
 * **Sidebar** a sinistra con la cronologia (collassabile, senza animare la larghezza), **top
 * bar** con l'identità dell'app e la pillola a tre voci, **pannello affiancato** ridimensionabile
 * con tutto schermo, la superficie **Artefatti** (terzo pannello, ticket 183), **impostazioni**
 * in un popup centrato, i **File** del workspace a pagina intera dalle impostazioni.
 *
 * Tre regole non negoziabili, perché sono correttezza e non estetica:
 *
 * 1. **la chat non si smonta mai** — lo stream SSE vive dentro `ChatWorkspace`, e smontarlo a
 *    metà turno perde la risposta: le superfici si nascondono (`hidden` + `inert`);
 * 2. **il drag non passa da React** — durante il trascinamento si scrive una CSS var sul nodo,
 *    `setState` una volta sola al `pointerup`;
 * 3. **l'URL è la navigazione** — superficie, scheda e chat aperta stanno lì, il resto
 *    (collasso, larghezza) è chrome del dispositivo e sta in `localStorage`.
 */
export function AppWorkspace({
  manifest,
  panel,
  hitlRenderers,
  pendingDraft,
  onActionsCommitted,
  onNewChat,
  overlay,
  panelStateRef,
}: AppWorkspaceProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const userId = user?.id ?? "anon";

  // Il parser accetta lo slug di **qualunque** pannello dichiarato dall'app (condiviso del
  // plugin o di un agente): l'agente attivo si legge proprio da questo URL, quindi non si
  // può sapere prima quale pannello sarà quello mostrato (ticket 195).
  const route = parseShellPath(
    subPath(location.pathname, manifest.basePath),
    panelSlugs(panel, manifest.agents),
  );

  const [prefs, setPrefs] = useState<ShellPrefs>(() =>
    readShellPrefs(userId, manifest.id),
  );
  const [fullscreen, setFullscreen] = useState(false);

  // Il titolo della scheda dice in che app si è (QA UI 2026-12-18).
  const appTitleEffect = manifest.name;
  useEffect(() => {
    if (appTitleEffect) document.title = `${appTitleEffect} · FuegoLAB`;
  }, [appTitleEffect]);

  const [settingsOpen, setSettingsOpen] = useState(false);
  // I File non sono più una superficie: si aprono a pagina intera dalle impostazioni.
  const [filesPageOpen, setFilesPageOpen] = useState(false);
  // L'artefatto aperto nella superficie Artefatti: serve alla cornice per la presenza.
  // La **sorgente di verità** è l'URL (`?artefatto=<id>`), lo stato lo segue: con due
  // scritture (stato + URL) la chiusura riapriva il documento per una race fra
  // `setState` urgente e la transition di React Router (QA UI g2, 2026-12-18).
  const [openArtifactId, setOpenArtifactId] = useState<string | null>(() =>
    new URLSearchParams(location.search).get("artefatto"),
  );
  const artefattoDaUrl = new URLSearchParams(location.search).get("artefatto");
  useEffect(() => {
    setOpenArtifactId(artefattoDaUrl);
  }, [artefattoDaUrl]);
  const [sidebarMobileOpen, setSidebarMobileOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<ChatShellSnapshot>(SNAPSHOT_INIZIALE);

  // ── istanze (ticket 175) ──────────────────────────────────────────────────
  //    La lista viene dall'API (`GET /api/v1/instances?app=`). Un'app **con** l'istanza di
  //    default (Libri, Fitness) si comporta come prima anche prima che la lista arrivi o
  //    quando il default non è ancora materializzato (lo crea il server all'uso); un'app
  //    **senza** default (Viaggi, Studio) aspetta la lista e, se è vuota, invita a creare
  //    la prima. Vedi `instancePhase`.
  const hasDefaultInstance = Boolean(manifest.defaultInstanceName);
  const instancesQuery = useInstancesQuery(manifest.id);
  const instancesData = instancesQuery.data;
  const instances = useMemo(() => instancesData ?? [], [instancesData]);
  const phase: InstancePhase =
    instancesQuery.isError && instancesData === undefined
      ? hasDefaultInstance
        ? "ready"
        : "empty"
      : instancePhase(instancesData, hasDefaultInstance);

  // Lazy: al primo render l'id c'è già (l'auth guard aspetta la sessione) e leggerlo
  // in una `useEffect` faceva partire la selezione con `null` (QA UI 2026-12-18: rientrando
  // in Media l'agente tornava Video e la memoria veniva sovrascritta).
  const [storedInstanceId, setStoredInstanceId] = useState<string | null>(() =>
    user?.id ? readStoredInstance(user.id, manifest.id) : null,
  );
  useEffect(() => {
    if (!user?.id) return;
    setStoredInstanceId(readStoredInstance(user.id, manifest.id));
  }, [user?.id, manifest.id]);

  const activeInstanceId = pickActiveInstanceId(instances, {
    routeInstanceId: route.instanceId,
    storedInstanceId,
  });
  const activeInstance = instances.find((instance) => instance.id === activeInstanceId) ?? null;
  // L'ultima istanza usata si scrive quando cambia: è memoria, non navigazione.
  useEffect(() => {
    if (!user?.id || !activeInstanceId) return;
    writeStoredInstance(user.id, manifest.id, activeInstanceId);
  }, [user?.id, manifest.id, activeInstanceId]);

  // Aprire un artefatto scrive l'URL e basta (lo stato segue): reload, indietro e link
  // condivisi riaprono lo stesso documento. Aprire **aggiunge** una voce di cronologia
  // (Indietro → lista, Avanti → documento); chiudere la **sostituisce**, così non si
  // torna al documento appena chiuso (QA UI g2, 2026-12-18).
  const apriArtefatto = useCallback(
    (id: string | null) => {
      const params = new URLSearchParams(location.search);
      if (id) params.set("artefatto", id);
      else params.delete("artefatto");
      const search = params.toString();
      const target = `${location.pathname}${search ? `?${search}` : ""}`;
      if (`${location.pathname}${location.search}` === target) return;
      navigate(target, { replace: id === null });
    },
    [location.pathname, location.search, navigate],
  );

  const showInstanceRail =
    phase === "ready" && instanceRailVisible(instances, hasDefaultInstance);

  // ── agente attivo: una conseguenza, non un quarto posto dove vive lo stato ─────
  //    Ordine: la chat aperta (dato vero), l'URL (`/app/a/<id>`), l'ultimo usato in
  //    `localStorage`, il primo del manifest. Vedi `pickActiveAgentId`.
  //    Gli agenti sono quelli dell'**istanza attiva** (definizioni del manifest nel suo
  //    ordine); senza istanze — caricamento o default non ancora nato — il manifest intero.
  const agents = useMemo(
    () => instanceAgents(manifest.agents, activeInstance),
    [manifest.agents, activeInstance],
  );
  const multiAgent = agentRailVisible(agents);
  /** Il rail da 56 px c'è se elenca almeno una cosa: istanze o agenti. */
  const railVisible = multiAgent || showInstanceRail;
  const [storedAgentId, setStoredAgentId] = useState<string | null>(() =>
    user?.id ? readStoredAgent(user.id, manifest.id) : null,
  );
  useEffect(() => {
    // La chiave porta lo `userId`: si legge **dopo** il login, o sarebbe dell'anonimo.
    if (!user?.id) return;
    setStoredAgentId(readStoredAgent(user.id, manifest.id));
  }, [user?.id, manifest.id]);

  const chatAgentId =
    snapshot.chats.find((chat) => chat.id === snapshot.activeChatId)?.agentId ?? null;
  const activeAgentId = pickActiveAgentId(agents, {
    chatAgentId,
    routeAgentId: route.agentId,
    storedAgentId,
  });

  // ── il pannello dell'agente attivo (ticket 195) ──────────────────────────────
  //    L'agente dichiara il suo `panel` nel manifest → si mostra quello; se non lo dichiara
  //    eredita il pannello **condiviso** del plugin (`panel` passato dal `RootComponent`: è
  //    l'eccezione, il caso di Fitness e Libri); se non c'è nessuno dei due, niente pannello.
  //    Etichetta e slug sono quelli del pannello mostrato (per-agente o del plugin).
  const shownPanel =
    manifest.layout === "tabs" ? null : activePanel(agents, activeAgentId, panel);
  const panelAvailable = shownPanel !== null;
  const panelLabel = shownPanel?.label ?? "";
  /** Il pannello condiviso del plugin (quando l'agente non ne dichiara uno). */
  const sharedPanel = shownPanel?.shared ?? null;
  /** Il contenuto del pannello dichiarato dall'agente attivo, se è lui a portarne uno. */
  const agentPanel = shownPanel?.agent?.panel ?? null;
  const AgentPanelComponent = agentPanel?.component ?? null;
  const panelSlug = panelSegment(panelLabel);
  const surface: ShellSurface =
    route.surface === "panel" && !panelAvailable ? "chat" : route.surface;
  // Letto da un ref dentro `go`: con il pannello per-agente lo slug cambia col cambio
  // agente, ma `go` deve restare **stabile** (lo usano `createChat` e la palette).
  const panelSlugRef = useRef(panelSlug);
  panelSlugRef.current = panelSlug;

  // Letto da un ref dentro `go`: la callback resta **stabile**, o cambierebbe identità a
  // ogni cambio agente (e `createChat` con lei, e l'effetto del prompt esterno).
  const activeAgentRef = useRef<string | null>(activeAgentId);
  activeAgentRef.current = activeAgentId;

  // «L'ultimo agente usato» si scrive quando cambia: è memoria, non navigazione.
  useEffect(() => {
    if (!user?.id || !activeAgentId) return;
    writeStoredAgent(user.id, manifest.id, activeAgentId);
  }, [user?.id, manifest.id, activeAgentId]);

  const [createInstanceOpen, setCreateInstanceOpen] = useState(false);
  const createInstanceMutation = useCreateInstance(manifest.id);

  const isDesktop = useMediaQuery("(min-width: 768px)");
  const panelOpen = surface === "panel" && panelAvailable;
  const surfaceAnimated = useChangedAfterMount(surface);
  const panelTabAnimated = useChangedAfterMount(sharedPanel?.activeTab);
  const agentPanelAnimated = useChangedAfterMount(activeAgentId);
  const shellRef = useRef<HTMLDivElement | null>(null);
  /**
   * La colonna del **contenuto** (top bar, chat, pannello): la shell meno rail e
   * cronologia. È questa che si misura, non la shell: con 56 px di rail e 240 di
   * cronologia, clampare sulla shell darebbe un pannello che mangia la chat (misurato:
   * 1024 − 56 − 240 − 420 = 308 px di chat, sotto il `CHAT_MIN` di 320).
   */
  const contentRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const chatControls = useRef<ChatHeaderControls | null>(null);

  // Il chrome si ricorda per **account e app**: due utenti sullo stesso browser non si
  // scambiano il layout (DESIGN.md).
  useEffect(() => {
    writeShellPrefs(userId, manifest.id, prefs);
  }, [prefs, userId, manifest.id]);

  /*
   * La colonna del contenuto si **misura**, non si clampa. Il clamp scriveva in `prefs`, che è
   * lo stato che si persiste: 720 → 1024 → 408 → 768 → 300, e la larghezza scelta dall'utente
   * non tornava più (su ogni dispositivo, per quell'account). Ora la misura alimenta un valore
   * derivato (`resolvePanelLayout`) e lo storage tocca solo l'intenzione.
   */
  const [shellWidth, setShellWidth] = useState(0);
  useEffect(() => {
    // La shell non è nel DOM mentre le istanze caricano (Viaggi, Studio): l'effetto deve
    // ripartire quando la fase cambia, o `shellWidth` resta 0 e il layout ripiega sullo
    // split cieco (a 768 la chat finiva larga 28px — QA UX giro B).
    if (phase !== "ready") return;
    const node = shellRef.current;
    if (!node) return;
    const misura = () => {
      const next = Math.round(node.clientWidth);
      setShellWidth((prev) => (prev === next ? prev : next));
    };
    misura();
    const observer = new ResizeObserver(misura);
    observer.observe(node);
    return () => observer.disconnect();
  }, [phase]);

  /*
   * Quanto chrome c'è a sinistra, secondo l'**intenzione** e non secondo ciò che si vede: se si
   * misurasse la colonna del contenuto, l'auto-collasso della cronologia la allargherebbe di 240
   * px, la condizione non reggerebbe più e la colonna si riaprirebbe — un ciclo a ogni frame
   * (`ResizeObserver loop`). Qui il conto è stabile: shell meno il chrome voluto.
   */
  const chromeWidth = !isDesktop
    ? 0
    : railVisible
      ? 56 + (prefs.collapsed ? 0 : SIDEBAR_WIDTH)
      : prefs.collapsed
        ? 56
        : SIDEBAR_WIDTH;
  const availableWidth = Math.max(0, shellWidth - chromeWidth);

  const layout = resolvePanelLayout({
    preferredWidth: prefs.panelWidth,
    contentWidth: availableWidth,
    sidebarExpanded: !prefs.collapsed,
    isDesktop,
    panelOpen,
  });

  // `go` riempie i due pezzi che una destinazione può non nominare: l'agente e l'istanza
  // correnti. Lette da un ref, così la callback resta **stabile** (la usano `createChat`
  // e l'effetto del prompt esterno).
  const activeInstanceUrlRef = useRef<string | null>(null);
  activeInstanceUrlRef.current = showInstanceRail ? activeInstanceId : null;

  const go = useCallback(
    (
      next: Omit<ShellRoute, "agentId" | "instanceId"> & {
        agentId?: string | null;
        instanceId?: string | null;
      },
      options?: { replace?: boolean },
    ) => {
      // L'agente entra nell'URL solo dove serve (chat aperta = si deriva da lei).
      // L'istanza resta solo quando il livello istanza esiste (`/i/<id>`).
      navigate(
        shellPath(manifest.basePath, panelSlugRef.current, {
          ...next,
          agentId: next.agentId ?? activeAgentRef.current,
          instanceId: next.instanceId ?? activeInstanceUrlRef.current,
        }),
        options,
      );
    },
    [navigate, manifest.basePath],
  );

  const setSurface = useCallback(
    (next: ShellSurface) => {
      if (next === "panel" && !panelAvailable) return;
      if (next !== "panel") setFullscreen(false);
      go({
        surface: next,
        chatId: next === "chat" ? route.chatId : null,
        agentId: activeAgentRef.current,
      });
    },
    [go, panelAvailable, route.chatId],
  );

  // ── artefatti: una sola fonte per i conteggi (pillola, scheda, pagina) ───────
  //    La lista è in cache (React Query): niente fetch a mano, niente evento. La stessa
  //    invalidazione muove i widget (`dataVersion`) e i conteggi.
  // Gli artefatti sono dell'**istanza** attiva (ticket 182): la lista cambia con lei.
  const artifactsQuery = useArtifactsQuery(manifest.id, activeInstanceId);
  const artifacts = artifactsQuery.data ?? [];
  const artifactsError = artifactsQuery.error instanceof Error
    ? artifactsQuery.error.message
    : null;
  const { invalidate: invalidateArtifacts } = useArtifactMutations(manifest.id);
  const refreshArtifacts = invalidateArtifacts;

  // ── chat: snapshot per la sidebar e comandi dalla cornice ───────────────────
  const handleSnapshot = useCallback((next: ChatShellSnapshot) => setSnapshot(next), []);

  const selectChat = useCallback(
    (chatId: string) => {
      chatControls.current?.selectChat(chatId);
      go({ surface: "chat", chatId, agentId: null });
      setSidebarMobileOpen(false);
    },
    [go],
  );

  /**
   * Cambio agente: si apre l'**ultima chat** di quell'agente, o nessuna chat.
   *
   * Il cambio passa da `selectChat` (lo stesso canale della sidebar) invece che da un
   * effetto che sorvegli «la chat aperta è di un altro agente»: `ChatWorkspace` non si
   * monta mai e non si smonta mai, e c'è **un solo scrittore per verso** — la cornice
   * scrive, la chat esegue.
   */
  const selectAgent = useCallback(
    (agentId: string) => {
      const ultima = [...snapshot.chats]
        .filter((chat) => !chat.archived && chat.agentId === agentId)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
      chatControls.current?.selectChat(ultima?.id ?? null);
      go({
        surface: "chat",
        chatId: ultima?.id ?? null,
        agentId,
      });
      setSidebarMobileOpen(false);
    },
    [go, snapshot.chats],
  );

  const newChat = useCallback(() => {
    if (onNewChat) onNewChat();
    else chatControls.current?.newChat();
    go({ surface: "chat", chatId: null, agentId: null });
    setSidebarMobileOpen(false);
  }, [go, onNewChat]);

  /**
   * Cambio istanza: si chiude la chat aperta (le chat sono dell'istanza) e si entra nella
   * nuova con il suo primo agente. L'istanza va nell'URL (`/i/<id>`) perché a differenza
   * dell'agente non si deriva da niente: senza, un reload tornerebbe alla prima.
   */
  const selectInstance = useCallback(
    (instanceId: string) => {
      const target = instances.find((instance) => instance.id === instanceId) ?? null;
      const targetAgents = instanceAgents(manifest.agents, target);
      chatControls.current?.selectChat(null);
      go({
        surface: "chat",
        chatId: null,
        agentId: targetAgents[0]?.id ?? null,
        instanceId,
      });
      setSidebarMobileOpen(false);
    },
    [go, instances, manifest.agents],
  );

  const submitCreateInstance = useCallback(
    async (name: string, agentIds: string[]) => {
      const created = await createInstanceMutation.mutateAsync({ name, agentIds });
      setCreateInstanceOpen(false);
      const createdAgents = instanceAgents(manifest.agents, created);
      chatControls.current?.selectChat(null);
      go({
        surface: "chat",
        chatId: null,
        agentId: createdAgents[0]?.id ?? null,
        instanceId: created.id,
      });
    },
    [createInstanceMutation, go, manifest.agents],
  );

  /**
   * L'istanza attiva è stata cancellata dalle impostazioni (ticket 176): si chiude il
   * dialogo e si entra in quella che resta; se non ne resta nessuna, si torna al Launcher.
   * La lista è già stata aggiornata dalla mutazione (`useInstanceMutations`).
   */
  const handleInstanceDeleted = useCallback(
    (deletedId: string) => {
      setSettingsOpen(false);
      const next = instances.find((instance) => instance.id !== deletedId) ?? null;
      if (next) {
        selectInstance(next.id);
        return;
      }
      navigate("/");
    },
    [instances, navigate, selectInstance],
  );

  /*
   * La palette dei comandi (ticket 166) è montata in `App.tsx`, fuori da questa cornice: le
   * sue due azioni arrivano da qui con un bus, così il guscio esegue **i propri** percorsi
   * (`newChat`, il dialogo delle impostazioni) invece di vederli duplicati nella palette.
   */
  useEffect(
    () =>
      onShellCommand((command) => {
        if (command.type === "new-chat") newChat();
        else setSettingsOpen(true);
      }),
    [newChat],
  );

  /*
   * La chat appena **creata** non ha un id finché il server non risponde: l'unico momento in
   * cui l'indirizzo va scritto da qui è quello. `replace`: è lo stesso posto, non una tappa in
   * più nella cronologia.
   *
   * L'altra direzione (URL → chat) la fa `ChatWorkspace` da sé, quando l'id nell'URL cambia:
   * un solo scrittore per verso, o i due si rincorrono (successo davvero, e React lo dice con
   * «Maximum update depth exceeded»).
   */
  // Questa callback resta **stabile**, o cambierebbe identità a ogni navigazione e
  // `createChat` con lei (e l'effetto del prompt esterno rilancerebbe).
  const chatAttivata = useCallback(
    (chatId: string) => {
      go({ surface: "chat", chatId, agentId: null }, { replace: true });
    },
    [go],
  );

  // ── pannello: larghezza, drag e scorciatoie ────────────────────────────────
  const maxWidth = layout.maxWidth;
  const drag = useRef<{ startX: number; startW: number; width: number } | null>(null);

  const updateWidth = useCallback(
    (px: number) => {
      const next = Math.min(layout.maxWidth, Math.max(PANEL_MIN, Math.round(px)));
      setPrefs((prev) => (prev.panelWidth === next ? prev : { ...prev, panelWidth: next }));
    },
    [layout.maxWidth],
  );

  const onHandlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      startX: event.clientX,
      startW: layout.effectiveWidth,
      width: layout.effectiveWidth,
    };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  };

  /**
   * Un `pointermove` **non** fa `setState`: scrive una CSS var sul nodo del pannello (il suo
   * inline batte quella ereditata dalla cornice, quindi un re-render della chat durante lo
   * stream non fa saltare il bordo). Un `setState` per frame a 60–120 fps rifarebbe il render
   * della chat a ogni pixel di trascinamento.
   */
  const onHandlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const stato = drag.current;
    // La var va sulla colonna del contenuto, non sul pannello: il pannello **e** la pillola
    // flottante (che arretra di `--panel-width`) sono suoi discendenti. Sul pannello la
    // pillola non la vedeva e restava ferma fino al `pointerup`.
    const node = contentRef.current;
    if (!stato || !node) return;
    // Trascinare a sinistra allarga il pannello.
    const next = Math.min(
      layout.maxWidth,
      Math.max(PANEL_MIN, Math.round(stato.startW + (stato.startX - event.clientX))),
    );
    stato.width = next;
    node.style.setProperty("--panel-width", `${next}px`);
  };

  const endDrag = () => {
    const stato = drag.current;
    drag.current = null;
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    if (!stato) return;
    contentRef.current?.style.removeProperty("--panel-width");
    setPrefs((prev) =>
      prev.panelWidth === stato.width ? prev : { ...prev, panelWidth: stato.width },
    );
  };

  const onHandleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const passo = 32;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      updateWidth(prefs.panelWidth + passo);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      updateWidth(prefs.panelWidth - passo);
    } else if (event.key === "Home") {
      event.preventDefault();
      updateWidth(PANEL_MIN);
    } else if (event.key === "End") {
      event.preventDefault();
      updateWidth(PANEL_MAX);
    }
  };

  // Freschezza: quando una superficie **diventa** visibile si rilegge la sua famiglia.
  // Solo quella attiva (non tutte): è la regola decisa con l'utente.
  useSurfaceRefresh("chat", surface === "chat");
  useSurfaceRefresh("libreria", panelOpen && !fullscreen);
  useSurfaceRefresh("artifacts", surface === "artifacts");

  useEffect(() => {
    if (!panelOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (settingsOpen || sidebarMobileOpen || filesPageOpen) return;
      if (event.key === "Escape") {
        // Non chiudere pannello o tutto schermo mentre è aperto un dialogo o menu sopra.
        if (
          document.querySelector(
            '[role="dialog"], [role="alertdialog"], [data-radix-popper-content-wrapper]',
          )
        ) {
          return;
        }
        if (fullscreen) setFullscreen(false);
        else setSurface("chat");
        return;
      }
      const target = event.target as HTMLElement | null;
      const typing =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (!typing && (event.key === "f" || event.key === "F")) {
        event.preventDefault();
        if (isDesktop) setFullscreen((v) => !v);
      }
    };
    // Fase di cattura su `window`: alcuni overlay di sviluppo/widget fermano Escape prima
    // della fase bubble (come già gestito in `ChatWorkspace` e `QueueInspector`), bloccando
    // l'uscita dal tutto schermo da tastiera.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [
    panelOpen,
    fullscreen,
    settingsOpen,
    sidebarMobileOpen,
    filesPageOpen,
    isDesktop,
    setSurface,
  ]);

  const mobileDrawerRef = useRef<HTMLDivElement | null>(null);
  const wasMobileSidebarOpenRef = useRef(false);

  useEffect(() => {
    if (sidebarMobileOpen) {
      wasMobileSidebarOpenRef.current = true;
      const closeBtn = mobileDrawerRef.current?.querySelector<HTMLButtonElement>(
        `button[aria-label="${t("shell.closeSidebarAria")}"]`,
      );
      closeBtn?.focus({ preventScroll: true });
      const onKey = (event: KeyboardEvent) => {
        if (event.key === "Escape") setSidebarMobileOpen(false);
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }
    if (wasMobileSidebarOpenRef.current) {
      wasMobileSidebarOpenRef.current = false;
      const triggerBtn = contentRef.current?.querySelector<HTMLButtonElement>(
        `button[aria-label="${t("shell.expandAria")}"]`,
      );
      triggerBtn?.focus({ preventScroll: true });
    }
    return undefined;
  }, [sidebarMobileOpen]);

  useEffect(() => {
    if (!filesPageOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFilesPageOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [filesPageOpen]);

  const panelApi = useMemo<WorkspacePanelState>(
    () => ({
      open: panelOpen,
      width: layout.effectiveWidth,
      maxWidth: maxWidth,
      fullscreen,
      openPanel: () => setSurface("panel"),
      close: () => setSurface("chat"),
      toggle: () => setSurface(panelOpen ? "chat" : "panel"),
      setWidth: updateWidth,
      setFullscreen,
      toggleFullscreen: () => setFullscreen((v) => !v),
    }),
    [panelOpen, layout.effectiveWidth, maxWidth, fullscreen, setSurface, updateWidth],
  );

  useEffect(() => {
    if (panelStateRef) panelStateRef.current = panelApi;
  }, [panelStateRef, panelApi]);

  // Sul telefono il pannello è una vista piena: la chat non resta dietro a 0 px. Anche
  // Artefatti e la pagina File (dalle impostazioni) prendono tutto lo schermo, ma la chat
  // **non si smonta**: resta nascosta e inert dietro (`hidden`).
  const mobileViewport = useMobileKeyboardViewport(!isDesktop);
  const chatHidden =
    surface === "artifacts" ||
    filesPageOpen ||
    (panelOpen && (fullscreen || !isDesktop));

  // Presenza (ticket 190 + 183): il battito dice dove si sta guardando — l'app, l'istanza,
  // la chat davvero a schermo (l'URL se la nomina, o lo snapshot della chat che è aperta),
  // e **quale artefatto** si sta leggendo nella superficie Artefatti. Con `artifactId`: la
  // notifica di 182 tace solo per chi ha quel documento aperto; lista aperta, altra
  // superficie o app chiusa → la notifica nasce (`beatCoversTarget` lato server).
  const presenceBeat = buildPresenceBeat({
    appId: manifest.id,
    instanceId: activeInstanceId,
    chatId: chatHidden ? null : (route.chatId ?? snapshot.activeChatId),
    artifactId:
      surface === "artifacts" && !filesPageOpen ? openArtifactId : null,
  });
  usePresenceHeartbeat(presenceBeat);

  // Sorgenti dati dei widget: **un solo costruttore** per chat e artefatti.
  const uiCapability = resolveUi(manifest.capabilities);
  const widgetToolProvider = useMemo(
    () =>
      buildToolProvider(uiCapability?.queries, {
        routePrefix: manifest.capabilities.routePrefix,
      }),
    [uiCapability, manifest.capabilities],
  );

  // Preload del chunk widget (~2,5 MB, fuori dal precache PWA di proposito) alla prima
  // chat aperta, **solo** se l'app dichiara la capability `ui` (ticket 225): prima si
  // importava nell'idle a ogni apertura di app, anche per chi non avrebbe mai visto un
  // widget e per le app con `ui: false`. Si importa il **nostro** modulo, non
  // `@openuidev/*`: il confine del gate resta dov'è.
  const chatAperta = snapshot.activeChatId !== null;
  useEffect(() => {
    if (!shouldPreloadWidgets(manifest.capabilities) || !chatAperta) return;
    preloadWidgetsQuietly();
  }, [manifest.capabilities, chatAperta]);

  // I renderer HITL sono quelli del **core** (i moduli, 228) più quelli dichiarati dai
  // plugin: il plugin può sovrascrivere il core, non il contrario.
  const renderers = useMemo(
    () => ({ ...coreHitlRenderers, ...hitlRenderers }),
    [hitlRenderers],
  );

  // La pagina File è **dell'agente attivo**: il workspace è per agente
  // (`data/workspaces/<user>/<agent>/`), quindi i file e le skill sono i suoi. Un agente
  // che non dichiara `workspace` non ne ha uno: la pagina lo dice, non mostra quelli di un
  // altro (non c'è un "workspace condiviso" da cui pescare).
  const filesAgent =
    agents.find((agent) => agent.id === activeAgentId && agent.workspace) ?? null;
  // Senza workspace la pagina non si apre (la riga nelle impostazioni non c'è): se ci si
  // finiva da un altro agente, si richiude invece di mostrare una pagina vuota.
  useEffect(() => {
    if (filesPageOpen && !filesAgent) setFilesPageOpen(false);
  }, [filesPageOpen, filesAgent]);
  const agentChats = useMemo(
    () =>
      multiAgent
        ? snapshot.chats.filter((chat) => chat.agentId === activeAgentId)
        : snapshot.chats,
    [multiAgent, snapshot.chats, activeAgentId],
  );
  // La cronologia è già filtrata: una chat di un altro agente non è «aperta» per la sidebar.
  const sidebarActiveChatId = agentChats.some((chat) => chat.id === snapshot.activeChatId)
    ? snapshot.activeChatId
    : null;
  const archivedCount = agentChats.filter((chat) => chat.archived).length;
  const BrandIcon = manifest.icon;

  /*
   * La pillola delle superfici. **Due case**: la fascia della colonna (sopra la chat) quando il
   * pannello è chiuso, e la testata del pannello quando è aperto — la tua scelta: «in alto a
   * destra, poi quando apre la vista si integra in essa». Così non galleggia mai sopra il
   * pannello e non deve rincorrere `--panel-width` durante il trascinamento.
   */
  const pillolaOpzioni = [
    { value: "chat" as const, label: t("common.tabChat"), icon: MessageSquare },
    ...(panelAvailable
      ? [
          {
            value: "panel" as const,
            label: panelLabel,
            ...(BrandIcon ? { icon: BrandIcon } : {}),
          },
        ]
      : []),
    {
      value: "artifacts" as const,
      label: t("artifacts.title"),
      icon: Pin,
    },
  ];

  const pillolaSuperfici = (
    <SegmentedControl
      ariaLabel={t("shell.surfaceAria")}
      semantics="tabs"
      /*
       * Il nome **solo sulla voce attiva** (`collapseInactive`): le pagine chiuse sono due
       * icone. La larghezza però non cambia con la voce accesa — `SegmentedControl` riserva
       * sulla label la larghezza della più lunga, in `ch` (il font è monospazio): la pillola
       * non scivola di un pixel al cambio pagina.
       */
      collapseInactive
      size="sm"
      value={surface}
      onChange={(next: string) => setSurface(next as ShellSurface)}
      options={pillolaOpzioni}
    />
  );

  const chat = (
    <ChatWorkspace
      appId={manifest.id}
      instanceId={activeInstanceId ?? null}
      agents={agents}
      activeAgentId={activeAgentId}
      routeAgentId={route.agentId}
      hitlRenderers={renderers}
      pendingDraft={pendingDraft}
      onActionsCommitted={onActionsCommitted}
      headerless
      surfaceHidden={chatHidden}
      controlsRef={chatControls}
      initialChatId={route.chatId}
      onShellSnapshot={handleSnapshot}
      onChatActivated={chatAttivata}
      {...(widgetToolProvider ? { toolProvider: widgetToolProvider } : {})}
    />
  );

  /*
   * Con il rail la cronologia non ha un «rail suo»: chiusa, **non si disegna** (i 56 px
   * sono già del rail, e due rail sarebbero una colonna in più). Con un agente solo
   * resta la colonna da 56 px che il pannello usa per scorrere dentro, come prima.
   */
  // `layout.autoCollapseSidebar` è volatile: chiude la colonna per far stare lo split, senza
  // toccare la preferenza (chi ha la cronologia aperta la ritrova quando il pannello si chiude).
  // In overlay su desktop (768 px) la cronologia aperta finirebbe sotto il pannello (320 px di
  // rail + colonna contro 288 px di `panel.left`): si richiude allo stesso modo.
  const overlayAutoCollapse = isDesktop && panelOpen && layout.mode === "overlay";
  const sidebarCollapsedEff =
    prefs.collapsed || layout.autoCollapseSidebar || overlayAutoCollapse;
  const sidebarCollapsed = railVisible ? false : sidebarCollapsedEff;
  const historyVisible = !railVisible || !sidebarCollapsedEff;

  // Le istanze nel rail solo quando il livello esiste: con una sola istanza di un'app che
  // ha il default (Libri, Fitness) il rail resta quello di oggi, solo agenti.
  const railInstances = showInstanceRail ? instances : [];
  const instanceName = showInstanceRail ? activeInstance?.name : undefined;
  const activeChatTitle =
    agentChats.find((chat) => chat.id === sidebarActiveChatId)?.title ?? null;

  const chatRowActions = {
    onRenameChat: (chatId: string, title: string) =>
      chatControls.current?.renameChat(chatId, title) ?? Promise.resolve(),
    onToggleArchiveChat: (chatId: string) =>
      chatControls.current?.toggleArchiveChat(chatId) ?? Promise.resolve(),
    onDeleteChat: (chatId: string) =>
      chatControls.current?.deleteChat(chatId) ?? Promise.resolve(),
  };

  const sidebar = (
    <AppSidebar
      chats={agentChats}
      activeChatId={sidebarActiveChatId}
      streamingChatId={snapshot.streamingChatId}
      onSelectChat={selectChat}
      {...chatRowActions}
      onNewChat={newChat}
      onOpenSettings={() => setSettingsOpen(true)}
      title={manifest.name}
      {...(manifest.tagline ? { subtitle: manifest.tagline } : {})}
      collapsed={sidebarCollapsed}
      railMode={railVisible}
      instances={railInstances}
      activeInstanceId={activeInstanceId}
      onSelectInstance={selectInstance}
      onNewInstance={() => setCreateInstanceOpen(true)}
      {...(instanceName ? { instanceName } : {})}
      onCollapse={() => setPrefs((prev) => ({ ...prev, collapsed: true }))}
      onExpand={() => setPrefs((prev) => ({ ...prev, collapsed: false }))}
    />
  );

  const createInstanceDialog = (
    <CreateInstanceDialog
      open={createInstanceOpen}
      onClose={() => setCreateInstanceOpen(false)}
      agents={manifest.agents}
      {...(manifest.defaultInstanceName
        ? { defaultName: manifest.defaultInstanceName }
        : {})}
      onCreate={submitCreateInstance}
    />
  );

  // Un'app senza istanza di default (Viaggi, Studio) aspetta la lista, e se è vuota invita
  // a creare la prima: senza rail e senza colonna, l'uscita al Launcher è nello stato vuoto.
  if (phase === "loading") {
    return (
      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-canvas">
        <InstancesLoadingState />
      </div>
    );
  }

  if (phase === "empty") {
    return (
      <WidgetSourcesProvider value={widgetToolProvider}>
        <div className="flex h-full min-h-0 flex-col overflow-hidden bg-canvas">
          <InstancesEmptyState
            appName={manifest.name}
            appIcon={manifest.icon}
            onCreate={() => setCreateInstanceOpen(true)}
            onHome={() => navigate("/")}
          />
        </div>
        {createInstanceDialog}
      </WidgetSourcesProvider>
    );
  }

  return (
    <WidgetSourcesProvider value={widgetToolProvider}>
      <div
        data-kb-open={mobileViewport.keyboardOpen ? "true" : undefined}
        style={
          mobileViewport.keyboardOpen
            ? ({
                "--kb-inset": "0px",
                ...(mobileViewport.viewportHeight
                  ? { height: `${mobileViewport.viewportHeight}px` }
                  : {}),
              } as CSSProperties)
            : undefined
        }
        className="flex h-full min-h-0 flex-col overflow-hidden bg-canvas"
      >
        <div
          ref={shellRef}
          className="flex min-h-0 flex-1"
          style={{ "--panel-width": `${layout.effectiveWidth}px` } as CSSProperties}
        >
          {/*
           * Il gruppo di sinistra: rail (se più agenti) + cronologia, avvolti **insieme**.
           * L'ombra sta qui e non sui due pezzi: due ombre accostate facevano una striscia
           * doppia sul bordo, ed era la prima cosa che si vedeva.
           */}
          <div className="relative flex shrink-0 shadow-sidebar">
            {/*
             * La striscia da 56 px: **lo stesso componente** della colonna chiusa di un'app a un
             * agente. Col rail in più ci sono gli agenti; per il resto comandi, ordine e gesti
             * sono identici — prima erano due componenti che si somigliavano e divergevano.
             */}
            {isDesktop && railVisible ? (
              <AppSidebar
                strip
                chats={agentChats}
                activeChatId={sidebarActiveChatId}
                streamingChatId={snapshot.streamingChatId}
                onSelectChat={selectChat}
                onNewChat={newChat}
                onOpenSettings={() => setSettingsOpen(true)}
                onHome={() => navigate("/")}
                title={manifest.name}
                agents={multiAgent ? agents : []}
                activeAgentId={activeAgentId}
                onSelectAgent={selectAgent}
                instances={railInstances}
                activeInstanceId={activeInstanceId}
                onSelectInstance={selectInstance}
                onNewInstance={() => setCreateInstanceOpen(true)}
                historyOpen={!prefs.collapsed}
                onToggleHistory={() =>
                  setPrefs((prev) => ({ ...prev, collapsed: !prev.collapsed }))
                }
              />
            ) : null}

            {/* Con il rail accanto, la cronologia chiusa non si disegna affatto. */}
            {historyVisible ? (
              <div
                className={cn(
                  // Niente `overflow-hidden`: serve lasciar uscire i popup delle icone del rail.
                  "relative hidden shrink-0 md:block",
                  sidebarCollapsed && !railVisible ? "w-14" : "w-[264px]",
                )}
              >
                {isDesktop ? sidebar : null}
              </div>
            ) : null}
          </div>

          <div ref={contentRef} className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            {/*
             * Niente top bar: l'identità sta nella colonna di sinistra, e qui resta un solo
             * comando, **flottante** in alto a destra — la pillola delle superfici. Prima una
             * barra da 56 px attraversava tutta la larghezza e tagliava in due il pannello.
             */}
            <div className="flex min-h-0 flex-1">
              {/*
               * L'**area sinistra** (fascia + chat **o** superficie Artefatti) e, accanto, il
               * pannello.
               */}
              {/*
               * L'area sinistra prende il fondo della superficie che ospita: tela per la chat,
               * superficie per gli artefatti.
               */}
              <div
                className={cn(
                  "flex min-h-0 min-w-0 flex-1 flex-col",
                  surface === "artifacts" ? "bg-surface" : "bg-canvas",
                  panelOpen && (fullscreen || !isDesktop) && "hidden",
                )}
              >
                <div className="flex h-14 shrink-0 items-center gap-3 bg-surface px-3 shadow-[0_1px_0_0_var(--border-subtle)] md:h-12 md:bg-transparent md:px-4 md:shadow-none md:pointer-coarse:h-14">
                  {/* Telefono: cronologia + nome dell'app. */}
                  <IconButton
                    size="md"
                    variant="surface"
                    onClick={() => setSidebarMobileOpen(true)}
                    aria-label={t("shell.expandAria")}
                    className="bg-surface text-secondary shadow-soft ring-1 ring-subtle hover:text-primary md:hidden pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:after:inset-0"
                  >
                    <PanelLeftOpen className="h-4 w-4" />
                  </IconButton>
                  <span className="min-w-0 flex-1 truncate text-title font-semibold text-primary md:hidden">
                    {manifest.name}
                    {instanceName ? (
                      <span className="ml-1.5 text-meta font-normal text-muted">
                        {instanceName}
                      </span>
                    ) : null}
                  </span>
                  {isDesktop &&
                  surface === "chat" &&
                  (sidebarCollapsed || !historyVisible) &&
                  activeChatTitle ? (
                    <p className="hidden min-w-0 flex-1 truncate text-meta text-muted md:block">
                      {activeChatTitle}
                    </p>
                  ) : null}
                  {isDesktop && !panelOpen ? (
                    <div className="ml-auto inline-flex shrink-0 rounded-control shadow-soft ring-1 ring-subtle">
                      {pillolaSuperfici}
                    </div>
                  ) : null}
                </div>

                {/* La chat **non si smonta**: si nasconde. */}
                <div
                  className={cn("flex min-h-0 flex-1 flex-col", chatHidden && "hidden")}
                  inert={chatHidden ? true : undefined}
                >
                  {chat}
                </div>

                {surface === "artifacts" ? (
                  <section
                    className={cn(
                      "flex min-h-0 flex-1 flex-col",
                      surfaceAnimated && "motion-rise-fast",
                    )}
                  >
                    <ArtifactsSurface
                      appId={manifest.id}
                      artifacts={artifacts}
                      error={artifactsError}
                      onChanged={refreshArtifacts}
                      openId={openArtifactId}
                      onOpenId={apriArtefatto}
                      {...(widgetToolProvider ? { toolProvider: widgetToolProvider } : {})}
                    />
                  </section>
                ) : null}
              </div>

              {panelOpen ? (
                <>
                  {/*
                   * `overlay`: sotto la soglia di split il pannello non affianca la chat, le sta
                   * **sopra** con il suo backdrop. Prima, a 768 px, restava affiancato e alla
                   * chat restavano 172 px (il pannello 1,7 volte la primaria).
                   */}
                  {layout.mode === "overlay" && isDesktop && !fullscreen ? (
                    <button
                      type="button"
                      aria-label={t("shell.closePanel", { label: panelLabel })}
                      onClick={() => setSurface("chat")}
                      className="motion-fade-in fixed inset-0 z-[var(--z-overlay)] cursor-default bg-backdrop"
                    />
                  ) : null}

                  {isDesktop && !fullscreen && layout.mode === "split" ? (
                    <div
                      role="separator"
                      aria-label={t("shell.resizePanel", { label: panelLabel })}
                      aria-orientation="vertical"
                      aria-valuenow={layout.effectiveWidth}
                      aria-valuemin={PANEL_MIN}
                      aria-valuemax={maxWidth}
                      tabIndex={0}
                      onPointerDown={onHandlePointerDown}
                      onPointerMove={onHandlePointerMove}
                      onPointerUp={endDrag}
                      onPointerCancel={endDrag}
                      onKeyDown={onHandleKeyDown}
                      className="group relative z-[var(--z-floating)] -mx-1.5 hidden w-3 shrink-0 cursor-col-resize touch-none focus-visible:outline-none md:block"
                    >
                      {/* 12 px di area presa, **0 px visibili a riposo**: la cucitura a riposo è il bordo del
                          pannello. In hover/focus una barra da 2 px su coordinate intere (`left: 5px`),
                          mai `-translate-x-1/2` su una corda intera: cadeva a metà pixel e Chrome la
                          rendeva come due colonne al 50%. */}
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-y-0 left-[5px] w-[2px] bg-transparent transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] group-hover:bg-accent group-focus-visible:bg-accent"
                      />
                    </div>
                  ) : null}

                  <section
                    ref={panelRef}
                    aria-label={panelLabel}
                    className={cn(
                      "flex min-h-0 flex-col bg-surface",
                      surfaceAnimated && "motion-panel-in",
                      /*
                       * La superficie che porta una cucitura è **posizionata**: un discendente
                       * posizionato di un fratello precedente (la radice di `ChatWorkspace`)
                       * dipinge sopra il background e la `box-shadow` di un elemento statico —
                       * senza `relative` `--shadow-panel` c'è ma non si vede (0 pixel su 39
                       * misurati). Ma `relative` e `fixed` sono la stessa proprietà: non possono
                       * stare entrambi nella stringa (`cn` non fa merge, vince l'ordine del CSS).
                       */
                      fullscreen
                        ? "relative min-w-0 flex-1"
                        : layout.mode === "overlay" && isDesktop
                          ? "fixed inset-y-0 right-0 z-[var(--z-overlay)] w-[min(30rem,92vw)] shadow-panel"
                          : "relative min-w-0 flex-1 shadow-panel md:flex-none md:w-[var(--panel-width)]",
                    )}
                  >
                    <PanelHeader
                      label={panelLabel}
                      brandIcon={BrandIcon}
                      isDesktop={isDesktop}
                      fullscreen={fullscreen}
                      onToggleFullscreen={() => setFullscreen((v) => !v)}
                      onClose={() => setSurface("chat")}
                      pillola={pillolaSuperfici}
                    />

                    {sharedPanel?.tabs?.length ? (
                      <div className="shrink-0 px-4 pb-2">
                        <SegmentedControl
                          ariaLabel={panelLabel}
                          semantics="tabs"
                          size="sm"
                          scrollable
                          value={sharedPanel.activeTab ?? sharedPanel.tabs[0]!.id}
                          onChange={(id) => sharedPanel.onSelectTab?.(id)}
                          options={sharedPanel.tabs.map((tab) => ({
                            value: tab.id,
                            label: tab.label,
                            ...(tab.icon ? { icon: tab.icon } : {}),
                            ...(tab.badge ? { badge: tab.badge } : {}),
                          }))}
                        />
                      </div>
                    ) : null}

                    {/*
                     * Il contenuto: il pannello **dell'agente** attivo (lazy, come la radice
                     * del plugin: il suo chunk si scarica alla prima apertura) o, in mancanza,
                     * il pannello **condiviso** del plugin.
                     */}
                    <div className="flex min-h-0 flex-1 flex-col">
                      {sharedPanel ? (
                        <div
                          key={sharedPanel.activeTab ?? "__single"}
                          className={cn(
                            "flex min-h-0 flex-1 flex-col",
                            panelTabAnimated && "motion-rise-fast",
                          )}
                        >
                          {sharedPanel.content}
                        </div>
                      ) : AgentPanelComponent ? (
                        <Suspense
                          fallback={
                            <div className="flex h-full items-center justify-center text-meta text-muted">
                              {t("panel.loading")}
                            </div>
                          }
                        >
                          <div
                            key={activeAgentId ?? "__agent"}
                            className={cn(
                              "flex min-h-0 flex-1 flex-col",
                              agentPanelAnimated && "motion-rise-fast",
                            )}
                          >
                            <AgentPanelComponent />
                          </div>
                        </Suspense>
                      ) : null}
                    </div>
                  </section>
                </>
              ) : null}

            </div>
          </div>
        </div>

        {/* ── BARRA IN BASSO (telefono): tre voci, come la pillola ─────────── */}
        <nav
          aria-label={t("shell.navAria")}
          className="relative z-[var(--z-chrome)] flex shrink-0 bg-surface px-2 pt-0.5 pb-[var(--kb-inset,env(safe-area-inset-bottom))] shadow-[0_-1px_0_0_var(--border-subtle)] md:hidden"
        >
          <BottomTab
            active={surface === "chat"}
            onClick={() => setSurface("chat")}
            label={t("common.tabChat")}
            icon={<MessageSquare className="h-4 w-4" />}
          />
          {panelAvailable ? (
            <BottomTab
              active={surface === "panel"}
              onClick={() => setSurface("panel")}
              label={panelLabel}
              {...(BrandIcon ? { icon: <BrandIcon className="h-4 w-4" /> } : {})}
            />
          ) : null}
          <BottomTab
            active={surface === "artifacts"}
            onClick={() => setSurface("artifacts")}
            label={t("artifacts.title")}
            icon={<Pin className="h-4 w-4" />}
          />
        </nav>

        {/* ── SIDEBAR SU TELEFONO: vista piena da sinistra, sopra tutto ─────── */}
        <div
          className={cn(
            "fixed inset-0 z-[var(--z-overlay)] flex md:hidden",
            sidebarMobileOpen ? "pointer-events-auto" : "pointer-events-none",
          )}
          aria-hidden={sidebarMobileOpen ? undefined : true}
          inert={sidebarMobileOpen ? undefined : true}
        >
          <div
            ref={mobileDrawerRef}
            className={cn(
              "relative z-10 flex w-[85%] max-w-sm flex-col bg-surface shadow-[var(--panel-shadow)] transition-transform duration-[var(--motion-slow)] ease-[var(--ease-out)]",
              sidebarMobileOpen ? "translate-x-0" : "-translate-x-full",
            )}
          >
            <AppSidebar
              variant="mobile"
              chats={agentChats}
              activeChatId={sidebarActiveChatId}
              streamingChatId={snapshot.streamingChatId}
              onSelectChat={selectChat}
              {...chatRowActions}
              onNewChat={newChat}
              onOpenSettings={() => {
                setSidebarMobileOpen(false);
                setSettingsOpen(true);
              }}
              title={manifest.name}
              {...(manifest.tagline ? { subtitle: manifest.tagline } : {})}
              onClose={() => setSidebarMobileOpen(false)}
              agents={agents}
              activeAgentId={activeAgentId}
              onSelectAgent={selectAgent}
              instances={railInstances}
              activeInstanceId={activeInstanceId}
              onSelectInstance={selectInstance}
              onNewInstance={() => setCreateInstanceOpen(true)}
              {...(instanceName ? { instanceName } : {})}
            />
          </div>
          <button
            type="button"
            aria-label={t("common.close")}
            onClick={() => setSidebarMobileOpen(false)}
            className={cn(
              "flex-1 bg-backdrop transition-opacity duration-[var(--motion-slow)] ease-[var(--ease-out)]",
              sidebarMobileOpen ? "opacity-100" : "opacity-0",
            )}
          />
        </div>

        {/* I File del workspace a pagina intera, raggiunti dalle impostazioni (ticket 183).
            Non è una superficie della pillola e non ha un URL suo: la cornice resta montata
            dietro (la chat vive), il vecchio `/app/file` ricade sulla chat. */}
        {filesPageOpen ? (
          <div className="motion-rise-in fixed inset-0 z-[var(--z-overlay)] flex flex-col bg-canvas">
            <FilePage
              appId={manifest.id}
              instanceId={activeInstanceId ?? null}
              agent={filesAgent ? { id: filesAgent.id, name: filesAgent.name } : null}
              onBack={() => {
                setFilesPageOpen(false);
                setSettingsOpen(true);
              }}
              onClose={() => setFilesPageOpen(false)}
            />
          </div>
        ) : null}

        <SettingsDialog
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          agentName={agents.find((agent) => agent.id === activeAgentId)?.name}
          agentHasWorkspace={Boolean(filesAgent)}
          archivedCount={archivedCount}
          onOpenFiles={() => {
            setSettingsOpen(false);
            setFilesPageOpen(true);
          }}
          onNewInstance={() => {
            setSettingsOpen(false);
            setCreateInstanceOpen(true);
          }}
          {...(activeInstance
            ? {
                instanceSettings: {
                  instance: activeInstance,
                  agents: manifest.agents,
                  onDeleted: handleInstanceDeleted,
                },
              }
            : {})}
        />
        {createInstanceDialog}
      </div>
      {overlay}
    </WidgetSourcesProvider>
  );
}

export interface MobileViewportInput {
  isMobile: boolean;
  innerHeight: number;
  visualHeight: number | null;
  baselineHeight?: number;
  screenHeight?: number;
  isEditableFocused?: boolean;
}

export interface MobileViewportState {
  keyboardOpen: boolean;
  viewportHeight: number | null;
}

const KEYBOARD_LAYOUT_DIFF_PX = 100;
const KEYBOARD_BASELINE_DIFF_PX = 120;
const KEYBOARD_SCREEN_DIFF_PX = 240;

/**
 * Calcola lo stato della tastiera virtuale su mobile confrontando `innerHeight` e
 * `visualViewport.height` (o la riduzione rispetto all'altezza base quando un campo è a fuoco).
 * Su desktop o browser privi di `visualViewport` lascia invariato il layout.
 */
export function computeMobileViewportState(
  input: MobileViewportInput,
): MobileViewportState {
  if (!input.isMobile || input.visualHeight === null || input.visualHeight <= 0) {
    return { keyboardOpen: false, viewportHeight: null };
  }

  const layoutGap = input.innerHeight - input.visualHeight;
  const baselineGap =
    typeof input.baselineHeight === "number" && input.baselineHeight > 0
      ? input.baselineHeight - input.visualHeight
      : 0;
  const screenGap =
    typeof input.screenHeight === "number" && input.screenHeight > 0
      ? input.screenHeight - input.visualHeight
      : 0;

  const keyboardOpen =
    layoutGap > KEYBOARD_LAYOUT_DIFF_PX ||
    (baselineGap > KEYBOARD_BASELINE_DIFF_PX && Boolean(input.isEditableFocused)) ||
    (baselineGap > KEYBOARD_BASELINE_DIFF_PX + 60 &&
      screenGap > KEYBOARD_SCREEN_DIFF_PX);

  return {
    keyboardOpen,
    viewportHeight: keyboardOpen ? Math.round(input.visualHeight) : null,
  };
}

function isEditableElementActive(): boolean {
  if (typeof document === "undefined") return false;
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return false;
  const tag = active.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    active.isContentEditable
  );
}

function useMobileKeyboardViewport(isMobile: boolean): MobileViewportState {
  const [state, setState] = useState<MobileViewportState>({
    keyboardOpen: false,
    viewportHeight: null,
  });
  const baselineRef = useRef<{ width: number; height: number } | null>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const vv = window.visualViewport;
    if (!isMobile || !vv) {
      wasOpenRef.current = false;
      setState((prev) =>
        prev.keyboardOpen || prev.viewportHeight !== null
          ? { keyboardOpen: false, viewportHeight: null }
          : prev,
      );
      return;
    }

    let timerId: number | null = null;

    const measure = () => {
      const width = window.innerWidth;
      const innerHeight = window.innerHeight;
      const visualHeight = vv.height;
      const editable = isEditableElementActive();

      if (
        !baselineRef.current ||
        Math.abs(baselineRef.current.width - width) > 20
      ) {
        baselineRef.current = {
          width,
          height: Math.max(innerHeight, visualHeight),
        };
      } else if (!editable && innerHeight - visualHeight <= KEYBOARD_LAYOUT_DIFF_PX) {
        baselineRef.current.height = Math.max(
          baselineRef.current.height,
          innerHeight,
        );
      }

      const next = computeMobileViewportState({
        isMobile: true,
        innerHeight,
        visualHeight,
        baselineHeight: baselineRef.current.height,
        screenHeight: typeof window.screen?.height === "number" ? window.screen.height : 0,
        isEditableFocused: editable,
      });

      const root = document.documentElement;
      if (next.keyboardOpen) {
        root.dataset.kbOpen = "true";
        root.style.setProperty("--kb-inset", "0px");
        if (vv.offsetTop > 0 && typeof window.scrollTo === "function") {
          window.scrollTo(0, 0);
        }
      } else {
        delete root.dataset.kbOpen;
        root.style.removeProperty("--kb-inset");
        if (wasOpenRef.current && window.scrollY > 0 && typeof window.scrollTo === "function") {
          window.scrollTo(0, 0);
        }
      }
      wasOpenRef.current = next.keyboardOpen;

      setState((prev) =>
        prev.keyboardOpen === next.keyboardOpen &&
        prev.viewportHeight === next.viewportHeight
          ? prev
          : next,
      );
    };

    const scheduleMeasure = () => {
      measure();
      if (timerId !== null) window.clearTimeout(timerId);
      timerId = window.setTimeout(measure, 80);
    };

    measure();
    vv.addEventListener("resize", measure);
    vv.addEventListener("scroll", measure);
    window.addEventListener("resize", measure);
    document.addEventListener("focusin", scheduleMeasure);
    document.addEventListener("focusout", scheduleMeasure);

    return () => {
      if (timerId !== null) window.clearTimeout(timerId);
      vv.removeEventListener("resize", measure);
      vv.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
      document.removeEventListener("focusin", scheduleMeasure);
      document.removeEventListener("focusout", scheduleMeasure);
      const root = document.documentElement;
      delete root.dataset.kbOpen;
      root.style.removeProperty("--kb-inset");
    };
  }, [isMobile]);

  return state;
}

/** `matchMedia` come stato: la cornice deve sapere se è telefono o desktop, non solo il CSS. */
function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(
    () => typeof window !== "undefined" && window.matchMedia(query).matches,
  );
  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    onChange();
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, [query]);
  return matches;
}

export interface PanelHeaderProps {
  label: string;
  brandIcon?: ComponentType<{ className?: string }>;
  isDesktop: boolean;
  fullscreen: boolean;
  onToggleFullscreen: () => void;
  onClose: () => void;
  pillola: ReactNode;
}

/**
 * Testata del pannello laterale.
 *
 * Su desktop (non a tutto schermo) la pillola **è** la testata: sta allineata a destra con lo
 * stesso inset (`px-4`) e la stessa altezza (`h-12`) della fascia, coi comandi alla sua
 * sinistra, così al cambio di superficie non salta né in orizzontale né in verticale.
 */
export function PanelHeader({
  label,
  brandIcon: Icon,
  isDesktop,
  fullscreen,
  onToggleFullscreen,
  onClose,
  pillola,
}: PanelHeaderProps) {
  const hostPillola = isDesktop && !fullscreen;
  const comandi = (
    <div className="flex shrink-0 items-center gap-1">
      {isDesktop ? (
        <Tooltip
          label={fullscreen ? t("common.shrinkHint") : t("common.expandHint")}
          side="bottom"
        >
          <IconButton
            size="sm"
            variant="ghost"
            onClick={onToggleFullscreen}
            aria-pressed={fullscreen}
            aria-label={fullscreen ? t("common.shrink") : t("common.expand")}
            className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:after:inset-0"
          >
            {fullscreen ? (
              <Minimize2 className="h-4 w-4" />
            ) : (
              <Maximize2 className="h-4 w-4" />
            )}
          </IconButton>
        </Tooltip>
      ) : null}
      {/* Su telefono il pannello è un tab della barra in basso: niente X (D3, handoff). */}
      {isDesktop ? (
        <Tooltip label={t("common.close")} side="bottom">
          <IconButton
            size="sm"
            variant="ghost"
            onClick={onClose}
            aria-label={t("shell.closePanel", { label })}
            className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:after:inset-0"
          >
            <X className="h-4 w-4" />
          </IconButton>
        </Tooltip>
      ) : null}
    </div>
  );

  return (
    <div
      className={cn(
        "flex shrink-0 items-center px-4",
        hostPillola ? "h-12 gap-1 pointer-coarse:h-14" : "h-14 gap-3",
      )}
    >
      {hostPillola ? (
        <>
          {comandi}
          <div className="ml-auto inline-flex shrink-0 rounded-control shadow-soft ring-1 ring-subtle">
            {pillola}
          </div>
        </>
      ) : (
        <>
          {Icon ? <Icon className="h-4 w-4 shrink-0 text-muted" /> : null}
          <h2 className="min-w-0 flex-1 truncate text-title font-medium text-primary">
            {label}
          </h2>
          {comandi}
        </>
      )}
    </div>
  );
}
