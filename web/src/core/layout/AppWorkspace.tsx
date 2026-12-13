import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { FolderOpen, Maximize2, MessageSquare, Minimize2, X } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import type { ArtifactDto } from "@fuegolab/shared/artifacts";
import { ChatWorkspace } from "@/core/chat/ChatWorkspace";
import type { ChatHeaderControls, ChatShellSnapshot, ChatWorkspaceProps } from "@/core/chat/types";
import { useAuth } from "@/core/auth/AuthContext";
import { t } from "@/core/i18n/strings.it";
import { BottomTab, Chip, IconButton, cn } from "@/core/ui";
import { useArtifactsQuery, useArtifactMutations } from "@/core/artifacts/queries";
import { useSurfaceRefresh } from "@/core/data";
import { buildToolProvider } from "@/core/widgets/toolProvider";
import { WidgetSourcesProvider } from "@/core/widgets/SourcesContext";
import { coreHitlRenderers } from "@/core/hitl/renderers";
import { resolveUi } from "@fuegolab/shared/plugin";
import { AppSidebar } from "./AppSidebar";
import { AppTopBar } from "./AppTopBar";
import { FilePage } from "./FilePage";
import { SettingsDialog } from "./SettingsDialog";
import {
  PANEL_MAX,
  PANEL_MIN,
  clampPanelWidth,
  panelMaxWidth,
  panelSegment,
  parseShellPath,
  shellPath,
  subPath,
} from "./shell";
import type { ShellPrefs, ShellRoute, ShellSurface } from "./shell";
import { readShellPrefs, writeShellPrefs } from "./shell";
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
  onHistory?: () => void;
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
 * con tutto schermo, **pagina «File»** a due schede, **impostazioni** in un popup centrato.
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
  onHistory,
  onNewChat,
  overlay,
  panelStateRef,
}: AppWorkspaceProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const userId = user?.id ?? "anon";

  const panelAvailable = Boolean(panel) && manifest.layout !== "tabs";
  const panelSlug = panelSegment(panel?.label ?? "");
  const route = parseShellPath(subPath(location.pathname, manifest.basePath), panelSlug);
  const surface: ShellSurface =
    route.surface === "panel" && !panelAvailable ? "chat" : route.surface;

  const [prefs, setPrefs] = useState<ShellPrefs>(() =>
    readShellPrefs(userId, manifest.id),
  );
  const [fullscreen, setFullscreen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sidebarMobileOpen, setSidebarMobileOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<ChatShellSnapshot>(SNAPSHOT_INIZIALE);

  const isDesktop = useMediaQuery("(min-width: 768px)");
  const shellRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const chatControls = useRef<ChatHeaderControls | null>(null);

  // Il chrome si ricorda per **account e app**: due utenti sullo stesso browser non si
  // scambiano il layout (DESIGN.md).
  useEffect(() => {
    writeShellPrefs(userId, manifest.id, prefs);
  }, [prefs, userId, manifest.id]);

  /*
   * Clamp al mount **e** al resize: salvi 720 px su un monitor da 1024 e il pannello mangia
   * la chat. Il valore salvato non si corregge a mano: si limita qui, una volta per misura.
   */
  useEffect(() => {
    const node = shellRef.current;
    if (!node) return;
    const limita = () => {
      const max = panelMaxWidth(node.clientWidth);
      setPrefs((prev) => (prev.panelWidth > max ? { ...prev, panelWidth: max } : prev));
    };
    limita();
    const observer = new ResizeObserver(limita);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const go = useCallback(
    (next: ShellRoute, options?: { replace?: boolean }) => {
      navigate(shellPath(manifest.basePath, panelSlug, next), options);
    },
    [navigate, manifest.basePath, panelSlug],
  );

  const setSurface = useCallback(
    (next: ShellSurface) => {
      if (next === "panel" && !panelAvailable) return;
      if (next !== "panel") setFullscreen(false);
      go({
        surface: next,
        fileTab: route.fileTab,
        chatId: next === "chat" ? route.chatId : null,
      });
    },
    [go, panelAvailable, route.chatId, route.fileTab],
  );

  const setFileTab = useCallback(
    (tab: ShellRoute["fileTab"]) => go({ surface: "file", fileTab: tab, chatId: null }),
    [go],
  );

  // ── artefatti: una sola fonte per i conteggi (pillola, scheda, pagina) ───────
  //    La lista è in cache (React Query): niente fetch a mano, niente evento. La stessa
  //    invalidazione muove i widget (`dataVersion`) e i conteggi.
  const artifactsQuery = useArtifactsQuery(manifest.id);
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
      go({ surface: "chat", fileTab: route.fileTab, chatId });
      setSidebarMobileOpen(false);
    },
    [go, route.fileTab],
  );

  const newChat = useCallback(() => {
    if (onNewChat) onNewChat();
    else chatControls.current?.newChat();
    go({ surface: "chat", fileTab: route.fileTab, chatId: null });
    setSidebarMobileOpen(false);
  }, [go, onNewChat, route.fileTab]);

  const openArchived = useCallback(() => {
    if (onHistory) onHistory();
    else chatControls.current?.openArchived();
    setSidebarMobileOpen(false);
  }, [onHistory]);

  /*
   * La chat appena **creata** non ha un id finché il server non risponde: l'unico momento in
   * cui l'indirizzo va scritto da qui è quello. `replace`: è lo stesso posto, non una tappa in
   * più nella cronologia.
   *
   * L'altra direzione (URL → chat) la fa `ChatWorkspace` da sé, quando l'id nell'URL cambia:
   * un solo scrittore per verso, o i due si rincorrono (successo davvero, e React lo dice con
   * «Maximum update depth exceeded»).
   */
  // La scheda la legge da un ref: questa callback resta **stabile**, o cambierebbe identità
  // a ogni navigazione e `createChat` con lei (e l'effetto del prompt esterno rilancerebbe).
  const fileTabRef = useRef(route.fileTab);
  fileTabRef.current = route.fileTab;
  const chatAttivata = useCallback(
    (chatId: string) => {
      go({ surface: "chat", fileTab: fileTabRef.current, chatId }, { replace: true });
    },
    [go],
  );

  // ── pannello: larghezza, drag e scorciatoie ────────────────────────────────
  const maxWidth = panelMaxWidth(shellRef.current?.clientWidth ?? 0);
  const drag = useRef<{ startX: number; startW: number; width: number } | null>(null);

  const updateWidth = useCallback((px: number) => {
    const container = shellRef.current?.clientWidth ?? 0;
    setPrefs((prev) => {
      const next = clampPanelWidth(px, container);
      return prev.panelWidth === next ? prev : { ...prev, panelWidth: next };
    });
  }, []);

  const onHandlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { startX: event.clientX, startW: prefs.panelWidth, width: prefs.panelWidth };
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
    const node = panelRef.current;
    if (!stato || !node) return;
    const container = shellRef.current?.clientWidth ?? 0;
    // Trascinare a sinistra allarga il pannello.
    const next = clampPanelWidth(stato.startW + (stato.startX - event.clientX), container);
    stato.width = next;
    node.style.setProperty("--panel-width", `${next}px`);
  };

  const endDrag = () => {
    const stato = drag.current;
    drag.current = null;
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    if (!stato) return;
    panelRef.current?.style.removeProperty("--panel-width");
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

  const panelOpen = surface === "panel" && panelAvailable;

  // Freschezza: quando una superficie **diventa** visibile si rilegge la sua famiglia.
  // Solo quella attiva (non tutte): è la regola decisa con l'utente.
  useSurfaceRefresh("chat", surface === "chat");
  useSurfaceRefresh("libreria", panelOpen && !fullscreen);
  useSurfaceRefresh("file", surface === "file");

  useEffect(() => {
    if (!panelOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (settingsOpen || sidebarMobileOpen) return;
      if (event.key === "Escape") {
        if (fullscreen) setFullscreen(false);
        else setSurface("chat");
        return;
      }
      const target = event.target as HTMLElement | null;
      const typing =
        target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA");
      if (!typing && (event.key === "f" || event.key === "F")) {
        event.preventDefault();
        if (isDesktop) setFullscreen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panelOpen, fullscreen, settingsOpen, sidebarMobileOpen, isDesktop, setSurface]);

  useEffect(() => {
    if (!sidebarMobileOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSidebarMobileOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sidebarMobileOpen]);

  const panelApi = useMemo<WorkspacePanelState>(
    () => ({
      open: panelOpen,
      width: prefs.panelWidth,
      maxWidth: maxWidth,
      fullscreen,
      openPanel: () => setSurface("panel"),
      close: () => setSurface("chat"),
      toggle: () => setSurface(panelOpen ? "chat" : "panel"),
      setWidth: updateWidth,
      setFullscreen,
      toggleFullscreen: () => setFullscreen((v) => !v),
    }),
    [panelOpen, prefs.panelWidth, maxWidth, fullscreen, setSurface, updateWidth],
  );

  useEffect(() => {
    if (panelStateRef) panelStateRef.current = panelApi;
  }, [panelStateRef, panelApi]);

  // Sul telefono il pannello è una vista piena: la chat non resta dietro a 0 px.
  const chatHidden =
    surface === "file" || (panelOpen && (fullscreen || !isDesktop));

  // Sorgenti dati dei widget: **un solo costruttore** per chat e artefatti.
  const widgetToolProvider = useMemo(
    () =>
      buildToolProvider(resolveUi(manifest.capabilities)?.queries, {
        routePrefix: manifest.capabilities.routePrefix,
      }),
    [manifest.capabilities],
  );

  /**
   * I renderer HITL del core si aggiungono a quelli del plugin **solo** se l'app dichiara
   * `ui`: un'app senza superficie generata non ha widget da fissare, quindi non deve
   * vedere la card `pin_page`.
   */
  const renderers = useMemo(
    () =>
      resolveUi(manifest.capabilities)
        ? { ...coreHitlRenderers, ...hitlRenderers }
        : hitlRenderers,
    [manifest.capabilities, hitlRenderers],
  );

  // Il primo agente con workspace: la pagina File è del core, non del plugin.
  const filesAgent = manifest.agents.find((agent) => agent.workspace);
  const archivedCount = snapshot.chats.filter((chat) => chat.archived).length;
  const BrandIcon = manifest.icon;

  const chat = (
    <div className="flex h-full min-h-0 flex-col">
      <ChatWorkspace
        appId={manifest.id}
        agents={manifest.agents}
        hitlRenderers={renderers}
        pendingDraft={pendingDraft}
        onActionsCommitted={onActionsCommitted}
        headerless
        controlsRef={chatControls}
        initialChatId={route.chatId}
        onShellSnapshot={handleSnapshot}
        onChatActivated={chatAttivata}
        {...(widgetToolProvider ? { toolProvider: widgetToolProvider } : {})}
      />
    </div>
  );

  const sidebar = (
    <AppSidebar
      chats={snapshot.chats}
      activeChatId={snapshot.activeChatId}
      streamingChatId={snapshot.streamingChatId}
      onSelectChat={selectChat}
      onNewChat={newChat}
      onOpenArchived={openArchived}
      onOpenSettings={() => setSettingsOpen(true)}
      collapsed={prefs.collapsed}
      onCollapse={() => setPrefs((prev) => ({ ...prev, collapsed: true }))}
      onExpand={() => setPrefs((prev) => ({ ...prev, collapsed: false }))}
    />
  );

  return (
    <WidgetSourcesProvider value={widgetToolProvider}>
      <div className="flex h-full min-h-[100svh] flex-col overflow-hidden bg-canvas">
        <div
          ref={shellRef}
          className="flex min-h-0 flex-1"
          style={{ "--panel-width": `${prefs.panelWidth}px` } as CSSProperties}
        >
          {/* Il rail collassato resta largo 56 px: il pannello ci scorre dentro. */}
          <div
            className={cn(
              "relative hidden shrink-0 overflow-hidden md:block",
              prefs.collapsed ? "w-14" : "w-60",
            )}
          >
            {isDesktop ? sidebar : null}
          </div>

          <div className="flex min-w-0 flex-1 flex-col">
            <AppTopBar
              appName={manifest.name}
              tagline={manifest.tagline}
              agentName={manifest.agents[0]?.badgeLabel ?? manifest.agents[0]?.name}
              {...(panel ? { panelLabel: panel.label } : {})}
              {...(typeof panel?.count === "number" && panel ? { panelCount: panel.count } : {})}
              artifactsCount={artifacts.length}
              panelIcon={BrandIcon}
              surface={surface}
              onSurface={setSurface}
              onOpenSidebar={() => setSidebarMobileOpen(true)}
              showSurfaceSwitch={isDesktop}
            />

            <div className="flex min-h-0 flex-1">
              {/* La chat **non si smonta**: si nasconde. */}
              <div
                className={cn("flex min-w-0 flex-1 flex-col", chatHidden && "hidden")}
                inert={chatHidden ? true : undefined}
              >
                {chat}
              </div>

              {panelOpen ? (
                <>
                  {isDesktop && !fullscreen ? (
                    <div
                      role="separator"
                      aria-label={t("shell.resizePanel", { label: panel!.label })}
                      aria-orientation="vertical"
                      aria-valuenow={prefs.panelWidth}
                      aria-valuemin={PANEL_MIN}
                      aria-valuemax={maxWidth}
                      tabIndex={0}
                      onPointerDown={onHandlePointerDown}
                      onPointerMove={onHandlePointerMove}
                      onPointerUp={endDrag}
                      onPointerCancel={endDrag}
                      onKeyDown={onHandleKeyDown}
                      className="group relative z-10 -mx-1.5 hidden w-3 shrink-0 cursor-col-resize touch-none md:block"
                    >
                      <span className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-subtle transition-colors group-hover:bg-accent group-focus-visible:bg-accent" />
                    </div>
                  ) : null}

                  <section
                    ref={panelRef}
                    aria-label={panel!.label}
                    className={cn(
                      "flex min-h-0 flex-col bg-surface",
                      fullscreen ? "flex-1" : "w-full shrink-0 md:w-[var(--panel-width)]",
                    )}
                  >
                    <div className="flex h-12 shrink-0 items-center gap-2 px-3">
                      <BrandIcon className="h-4 w-4 shrink-0 text-muted" />
                      <h2 className="min-w-0 flex-1 truncate text-title font-medium text-primary">
                        {panel!.label}
                      </h2>
                      {typeof panel!.count === "number" ? (
                        <Chip size="sm" className="tabular-nums">
                          {panel!.count}
                        </Chip>
                      ) : null}
                      {isDesktop ? (
                        <IconButton
                          size="sm"
                          variant="ghost"
                          onClick={() => setFullscreen((v) => !v)}
                          aria-pressed={fullscreen}
                          aria-label={fullscreen ? t("common.shrink") : t("common.expand")}
                          title={fullscreen ? t("common.shrinkHint") : t("common.expandHint")}
                        >
                          {fullscreen ? (
                            <Minimize2 className="h-4 w-4" />
                          ) : (
                            <Maximize2 className="h-4 w-4" />
                          )}
                        </IconButton>
                      ) : null}
                      <IconButton
                        size="sm"
                        variant="ghost"
                        onClick={() => setSurface("chat")}
                        aria-label={t("shell.closePanel", { label: panel!.label })}
                        title={t("common.close")}
                      >
                        <X className="h-4 w-4" />
                      </IconButton>
                    </div>

                    {panel!.tabs?.length ? (
                      <nav
                        aria-label={panel!.label}
                        className="flex shrink-0 flex-wrap items-center gap-1 px-3 pb-2"
                      >
                        {panel!.tabs.map((tab) => {
                          const active = tab.id === panel!.activeTab;
                          return (
                            <button
                              key={tab.id}
                              type="button"
                              onClick={() => panel!.onSelectTab?.(tab.id)}
                              aria-current={active ? "page" : undefined}
                              className={cn(
                                "tap-target inline-flex items-center gap-1.5 rounded-pill px-3 py-1.5 text-meta transition-colors",
                                active
                                  ? "bg-accent font-semibold text-accent-fg"
                                  : "bg-elevated font-medium text-secondary hover:text-primary",
                              )}
                            >
                              {tab.icon}
                              <span>{tab.label}</span>
                              {tab.badge}
                            </button>
                          );
                        })}
                      </nav>
                    ) : null}

                    <div className="min-h-0 flex-1">{panel!.content}</div>
                  </section>
                </>
              ) : null}

              {surface === "file" ? (
                <section className="flex min-h-0 flex-1 flex-col bg-surface">
                  <FilePage
                    appId={manifest.id}
                    agent={filesAgent ? { id: filesAgent.id, name: filesAgent.name } : null}
                    tab={route.fileTab}
                    onTab={setFileTab}
                    artifacts={artifacts}
                    artifactsError={artifactsError}
                    onArtifactsChanged={refreshArtifacts}
                    {...(widgetToolProvider ? { toolProvider: widgetToolProvider } : {})}
                  />
                </section>
              ) : null}
            </div>
          </div>
        </div>

        {/* ── BARRA IN BASSO (telefono): tre voci, come la pillola ─────────── */}
        <nav className="relative z-10 flex shrink-0 bg-surface px-2 pt-0.5 pb-[env(safe-area-inset-bottom)] shadow-[0_-1px_0_0_var(--border-subtle)] md:hidden">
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
              label={panel!.label}
              icon={<BrandIcon className="h-4 w-4" />}
            />
          ) : null}
          <BottomTab
            active={surface === "file"}
            onClick={() => setSurface("file")}
            label={t("shell.tabFile")}
            icon={<FolderOpen className="h-4 w-4" />}
          />
        </nav>

        {/* ── SIDEBAR SU TELEFONO: vista piena da sinistra, sopra tutto ─────── */}
        <div
          className={cn(
            "fixed inset-0 z-50 flex transition-transform duration-300 ease-out md:hidden",
            sidebarMobileOpen ? "translate-x-0" : "-translate-x-full",
          )}
          aria-hidden={sidebarMobileOpen ? undefined : true}
          inert={sidebarMobileOpen ? undefined : true}
        >
          <div className="flex w-[85%] max-w-sm flex-col bg-surface shadow-[var(--panel-shadow)]">
            <AppSidebar
              variant="mobile"
              chats={snapshot.chats}
              activeChatId={snapshot.activeChatId}
              streamingChatId={snapshot.streamingChatId}
              onSelectChat={selectChat}
              onNewChat={newChat}
              onOpenArchived={openArchived}
              onOpenSettings={() => {
                setSidebarMobileOpen(false);
                setSettingsOpen(true);
              }}
              onClose={() => setSidebarMobileOpen(false)}
            />
          </div>
          <button
            type="button"
            aria-label={t("common.close")}
            onClick={() => setSidebarMobileOpen(false)}
            className="flex-1 bg-backdrop"
          />
        </div>

        <SettingsDialog
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          {...(filesAgent ? { agentName: filesAgent.name } : {})}
          archivedCount={archivedCount}
          onOpenFiles={() => {
            setSettingsOpen(false);
            go({ surface: "file", fileTab: "file", chatId: null });
          }}
        />
      </div>
      {overlay}
    </WidgetSourcesProvider>
  );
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
