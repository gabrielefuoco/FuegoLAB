import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Maximize2, MessageSquare, Minimize2, X } from "lucide-react";
import { ChatWorkspace } from "@/core/chat/ChatWorkspace";
import type { ChatHeaderControls, ChatWorkspaceProps } from "@/core/chat/types";
import { t } from "@/core/i18n/strings.it";
import { Chip } from "@/core/ui";
import { AppHeader } from "./AppHeader";
import { ArtifactsSheet } from "@/core/artifacts/ArtifactsSheet";
import { fetchArtifacts } from "@/core/artifacts/api";
import { onArtifactsChanged } from "@/core/artifacts/events";
import { buildToolProvider } from "@/core/widgets/toolProvider";
import { WidgetSourcesProvider } from "@/core/widgets/SourcesContext";
import { coreHitlRenderers } from "@/core/hitl/renderers";
import { useWorkspacePanel, WorkspaceShell } from "./WorkspaceShell";
import { resolveUi } from "@fuegolab/shared/plugin";
import { BottomTab } from "@/core/ui";
import { WorkspaceFilesSheet } from "@/core/workspace/WorkspaceFilesSheet";
import { WorkspaceSkillsSheet } from "@/core/workspace/WorkspaceSkillsSheet";
import type { WorkspacePanelState } from "./WorkspaceShell";
import type { FrontendAppManifest } from "@/core/registry/types";

/** Una linguetta dentro il pannello laterale (es. Allenamento · Dieta · Storico). */
export interface AppWorkspaceTab {
  id: string;
  label: string;
  icon?: ReactNode;
  badge?: ReactNode;
}

export interface AppWorkspacePanel {
  /** Etichetta del pannello: compare nel segmented in barra e nella sua testata. */
  label: string;
  count?: number;
  /** Linguette interne al pannello. Se assenti il contenuto è unico. */
  tabs?: AppWorkspaceTab[];
  activeTab?: string;
  onSelectTab?: (id: string) => void;
  content: ReactNode;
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

/**
 * La cornice comune a tutte le app.
 *
 * Rende: barra unica con segmented `Chat | <pannello>`, chat, pannello laterale
 * trascinabile (fino all'80%, `Espandi`/`F` per il tutto schermo), pagine esclusive
 * su telefono, due colonne su tablet, barra inferiore con due voci.
 *
 * Le app con `frame: "custom"` possono non usarla affatto: qui non c'è nulla che
 * li obblighi, è solo la strada più corta.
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
  const chatControls = useRef<ChatHeaderControls | null>(null);
  const [filesOpen, setFilesOpen] = useState(false);
  const [skillsOpen, setSkillsOpen] = useState(false);

  // Artefatti: sono del core, non del plugin. La sheet si apre dall header, e il
  // contatore si aggiorna quando un widget viene fissato dalla chat (evento sul window).
  const [artifactsOpen, setArtifactsOpen] = useState(false);
  const [artifactsCount, setArtifactsCount] = useState(0);
  const [artifactsRevision, setArtifactsRevision] = useState(0);

  const refreshArtifacts = useCallback(() => {
    fetchArtifacts(manifest.id)
      .then((list) => setArtifactsCount(list.length))
      .catch(() => setArtifactsCount(0));
  }, [manifest.id]);

  useEffect(() => {
    refreshArtifacts();
    return onArtifactsChanged(() => {
      setArtifactsRevision((n) => n + 1);
      refreshArtifacts();
    });
  }, [refreshArtifacts]);
  // Il primo agente con workspace: il pannello File è del core, non del plugin.
  const filesAgent = manifest.agents.find((agent) => agent.workspace);
  const BrandIcon = manifest.icon;

  const state = useWorkspacePanel({
    appId: manifest.id,
    layout: manifest.layout,
    hasSecondary: Boolean(panel),
    secondaryLabel: panel?.label ?? "",
    secondaryCount: panel?.count,
  });

  if (panelStateRef) panelStateRef.current = state;

  const openHistory = useCallback(
    () => chatControls.current?.openHistory(),
    [],
  );

  const newChat = useCallback(() => chatControls.current?.newChat(), []);
  const handleHistory = onHistory ?? openHistory;
  const handleNewChat = onNewChat ?? newChat;

  // Sorgenti dati dei widget: **un solo costruttore** per chat e artefatti. Il plugin
  // dichiara `capabilities.ui.queries`, qui diventa `{ nome → fetch }`.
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
   * vedere la card `pin_page` (né il tool che la propone, lato server). Il plugin non
   * registra niente: la fusione è della cornice.
   */
  const renderers = useMemo(
    () =>
      resolveUi(manifest.capabilities)
        ? { ...coreHitlRenderers, ...hitlRenderers }
        : hitlRenderers,
    [manifest.capabilities, hitlRenderers],
  );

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
        {...(widgetToolProvider ? { toolProvider: widgetToolProvider } : {})}
      />
    </div>
  );

  const panelBody = panel ? (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-3 px-5 pb-2 pt-5">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="truncate text-display font-light leading-none tracking-tight text-primary">
            {panel.label}
          </h2>
          {panel.count !== undefined ? (
            <Chip size="sm" className="tabular-nums">
              {panel.count}
            </Chip>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {state.mode !== "exclusive" ? (
            <button
              type="button"
              onClick={state.toggleFullscreen}
              aria-pressed={state.fullscreen}
              title={
                state.fullscreen
                  ? t("common.shrinkHint")
                  : t("common.expandHint")
              }
              aria-label={
                state.fullscreen ? t("common.shrink") : t("common.expand")
              }
              className="flex h-8 w-8 items-center justify-center rounded-full bg-elevated text-secondary transition-colors hover:text-primary"
            >
              {state.fullscreen ? (
                <Minimize2 className="h-4 w-4" />
              ) : (
                <Maximize2 className="h-4 w-4" />
              )}
            </button>
          ) : null}
          <button
            type="button"
            onClick={state.close}
            aria-label={t("common.close")}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-elevated text-secondary transition-colors hover:text-primary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {panel.tabs?.length ? (
        <nav
          aria-label={panel.label}
          className="flex shrink-0 flex-wrap items-center gap-1 px-5 pb-2"
        >
          {panel.tabs.map((tab) => {
            const active = tab.id === panel.activeTab;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => panel.onSelectTab?.(tab.id)}
                aria-current={active ? "page" : undefined}
                className={
                  active
                    ? "inline-flex items-center gap-1.5 rounded-full bg-accent px-3 py-1.5 text-meta font-semibold text-accent-fg"
                    : "inline-flex items-center gap-1.5 rounded-full bg-elevated px-3 py-1.5 text-meta font-medium text-secondary transition-colors hover:text-primary"
                }
              >
                {tab.icon}
                <span>{tab.label}</span>
                {tab.badge}
              </button>
            );
          })}
        </nav>
      ) : null}

      <div className="min-h-0 flex-1">{panel.content}</div>
    </div>
  ) : undefined;

  return (
    // Le sorgenti dei widget valgono per tutto ciò che la cornice disegna: chat,
    // artefatti e anteprime dentro le card HITL (`pin_page`), che senza sorgenti
    // mostrerebbero un widget vuoto.
    <WidgetSourcesProvider value={widgetToolProvider}>
      <div className="flex h-full min-h-[100svh] flex-col overflow-hidden bg-canvas">
        <AppHeader
          title={manifest.name}
          subtitle={manifest.tagline}
          agentBadge={manifest.agents[0]?.name}
          panel={panel ? state.headerPanel : undefined}
          onHistory={handleHistory}
          onNewChat={handleNewChat}
          onFiles={filesAgent ? () => setFilesOpen(true) : undefined}
          onSkills={filesAgent ? () => setSkillsOpen(true) : undefined}
          onArtifacts={() => setArtifactsOpen(true)}
          artifactsCount={artifactsCount}
        />
        <ArtifactsSheet
          open={artifactsOpen}
          onClose={() => setArtifactsOpen(false)}
          appId={manifest.id}
          revision={artifactsRevision}
          onCountChange={setArtifactsCount}
          {...(widgetToolProvider ? { toolProvider: widgetToolProvider } : {})}
        />
        <WorkspaceShell
          panel={state}
          primary={chat}
          secondary={panelBody}
          mobileTabBar={
            panel ? (
              <nav className="relative z-10 flex shrink-0 bg-surface px-2 pt-0.5 pb-[env(safe-area-inset-bottom)] shadow-[var(--ui-bottom-shadow)] md:hidden">
                <BottomTab
                  active={!state.open}
                  onClick={state.close}
                  label={t("common.tabChat")}
                  icon={<MessageSquare className="h-4 w-4" />}
                />
                <BottomTab
                  active={state.open}
                  onClick={state.toggle}
                  label={panel.label}
                  icon={<BrandIcon className="h-4 w-4" />}
                />
              </nav>
            ) : undefined
          }
        />
      </div>
      {filesAgent ? (
        <WorkspaceSkillsSheet
          appId={manifest.id}
          agentId={filesAgent.id}
          agentName={filesAgent.name}
          open={skillsOpen}
          onClose={() => setSkillsOpen(false)}
        />
      ) : null}
      {filesAgent ? (
        <WorkspaceFilesSheet
          appId={manifest.id}
          agentId={filesAgent.id}
          agentName={filesAgent.name}
          open={filesOpen}
          onClose={() => setFilesOpen(false)}
        />
      ) : null}
      {overlay}
    </WidgetSourcesProvider>
  );
}
