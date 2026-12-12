import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { t } from "@/core/i18n/strings.it";
import { cn } from "@/core/ui/cn";

/** Come l'app vuole dividere chat e parte secondaria. Dichiarato nel manifest, sovrascrivibile. */
export type WorkspaceLayout = "focus" | "split" | "tabs";

/**
 * Sotto 768 px il workspace è a **pagine esclusive**: la libreria non è un pop-up sopra la
 * chat, è una pagina (si passa da una all'altra, come nelle app del telefono).
 */
const PHONE_BELOW = 768;
/** Fra 768 e 1200 px c'è la vista **tablet**: due colonne, pannello stretto. */
const TABLET_BELOW = 1200;

export const PANEL_MIN = 360;
export const PANEL_DEFAULT = 560;
/** Su desktop il pannello può arrivare all'80% dello spazio, lasciando ~320 px alla chat. */
const DESKTOP_PANEL_FRACTION = 0.8;
const TABLET_PANEL_FRACTION = 0.5;
/** Oltre questa frazione la chat sparisce e il pannello prende tutto (isteresi sotto). */
const COLLAPSE_FRACTION = 0.85;
const COLLAPSE_MIN_PX = 900;
const HYSTERESIS_PX = 40;
/** Larghezza minima che resta alla chat perché resti leggibile. */
const CHAT_MIN_PX = 320;

const STORE_PREFIX = "pos:workspace:";

export type WorkspaceMode = "exclusive" | "tablet" | "desktop";

export function workspaceMode(containerWidth: number): WorkspaceMode {
  if (containerWidth < PHONE_BELOW) return "exclusive";
  if (containerWidth < TABLET_BELOW) return "tablet";
  return "desktop";
}

/** Larghezza massima del pannello per quella larghezza di contenitore. */
export function panelMaxWidth(containerWidth: number): number {
  if (containerWidth < PHONE_BELOW) return containerWidth;
  const fraction =
    containerWidth < TABLET_BELOW
      ? containerWidth * TABLET_PANEL_FRACTION
      : Math.max(820, containerWidth * DESKTOP_PANEL_FRACTION);
  return Math.max(PANEL_MIN, Math.min(fraction, containerWidth - CHAT_MIN_PX));
}

export function clampPanelWidth(px: number, containerWidth = 1280): number {
  if (!Number.isFinite(px)) return PANEL_DEFAULT;
  const max = panelMaxWidth(containerWidth);
  return Math.min(max, Math.max(PANEL_MIN, Math.round(px)));
}

/** Larghezza oltre la quale la chat sparisce e il pannello prende tutto. */
export function collapseThreshold(containerWidth: number): number {
  return Math.max(
    COLLAPSE_MIN_PX,
    Math.round(containerWidth * COLLAPSE_FRACTION),
  );
}

/** Decide il nuovo stato di collasso applicando l'isteresi (evita sfarfallii al bordo). */
export function nextCollapsed(params: {
  collapsed: boolean;
  width: number;
  threshold: number;
  open: boolean;
  layout: WorkspaceLayout;
  exclusive: boolean;
}): boolean {
  const { collapsed, width, threshold, open, layout, exclusive } = params;
  if (!open || layout !== "focus" || exclusive) return false;
  if (!collapsed && width >= threshold) return true;
  if (collapsed && width < threshold - HYSTERESIS_PX) return false;
  return collapsed;
}

interface StoredPanel {
  open: boolean;
  width: number;
}

function readStored(appId: string): StoredPanel {
  try {
    const raw = localStorage.getItem(STORE_PREFIX + appId);
    if (!raw) return { open: false, width: PANEL_DEFAULT };
    const parsed = JSON.parse(raw) as Partial<StoredPanel>;
    return {
      open: typeof parsed.open === "boolean" ? parsed.open : false,
      width: typeof parsed.width === "number" ? parsed.width : PANEL_DEFAULT,
    };
  } catch {
    return { open: false, width: PANEL_DEFAULT };
  }
}

export interface WorkspacePanelState {
  layout: WorkspaceLayout;
  open: boolean;
  /** Larghezza richiesta / ricordata (già limitata dal contenitore). */
  width: number;
  containerWidth: number;
  mode: WorkspaceMode;
  maxWidth: number;
  threshold: number;
  /** La libreria occupa tutto lo spazio (chat nascosta). */
  fullscreen: boolean;
  toggleFullscreen: () => void;
  setFullscreen: (v: boolean) => void;
  chatCollapsed: boolean;
  /** C'è una vista secondaria e il layout la prevede. */
  available: boolean;
  toggle: () => void;
  close: () => void;
  openPanel: () => void;
  setWidth: (px: number) => void;
  observeContainer: (width: number) => void;
  headerPanel: {
    label: string;
    count?: number;
    open: boolean;
    enabled: boolean;
    onToggle: () => void;
  };
}

export function useWorkspacePanel(params: {
  appId: string;
  layout: WorkspaceLayout;
  hasSecondary: boolean;
  secondaryLabel: string;
  secondaryCount?: number;
}): WorkspacePanelState {
  const { appId, layout, hasSecondary, secondaryLabel, secondaryCount } =
    params;

  const initial = useRef<StoredPanel | null>(null);
  if (initial.current === null) initial.current = readStored(appId);

  const [open, setOpen] = useState(initial.current.open);
  const [rawWidth, setRawWidth] = useState(initial.current.width);
  const [containerWidth, setContainerWidth] = useState(0);

  const measured = containerWidth > 0 ? containerWidth : 1280;
  const mode = workspaceMode(measured);
  const maxWidth = panelMaxWidth(measured);
  const width = clampPanelWidth(rawWidth, measured);
  const threshold = collapseThreshold(measured);
  const exclusive = mode === "exclusive";
  const available = hasSecondary && layout !== "tabs";

  useEffect(() => {
    try {
      localStorage.setItem(
        STORE_PREFIX + appId,
        JSON.stringify({ open, width }),
      );
    } catch {
      // storage non disponibile: lo stato resta in memoria
    }
  }, [appId, open, width]);

  const setWidth = useCallback(
    (px: number) => setRawWidth(clampPanelWidth(px, measured)),
    [measured],
  );
  const toggle = useCallback(() => setOpen((v) => !v), []);
  const close = useCallback(() => setOpen(false), []);
  const openPanel = useCallback(() => setOpen(true), []);
  const observeContainer = useCallback((w: number) => {
    setContainerWidth((prev) => (Math.abs(prev - w) < 1 ? prev : w));
  }, []);

  const [fullscreen, setFullscreenState] = useState(false);
  const setFullscreen = useCallback((v: boolean) => setFullscreenState(v), []);
  const toggleFullscreen = useCallback(() => setFullscreenState((v) => !v), []);

  // Uscendo dal pannello (o su telefono) il tutto schermo non ha senso: si azzera.
  useEffect(() => {
    if (!open || exclusive || layout !== "focus") setFullscreenState(false);
  }, [open, exclusive, layout]);

  // Trascinare oltre la soglia (possibile solo su schermi molto larghi) attiva il
  // tutto schermo; il pulsante dedicato lo fa sempre, indipendentemente dalla larghezza.
  useEffect(() => {
    if (containerWidth <= 0 || exclusive) return;
    setFullscreenState((prev) =>
      nextCollapsed({
        collapsed: prev,
        width,
        threshold,
        open,
        layout,
        exclusive,
      }),
    );
  }, [containerWidth, exclusive, width, threshold, open, layout]);

  return {
    layout,
    open,
    width,
    containerWidth: measured,
    mode,
    maxWidth,
    threshold,
    fullscreen,
    toggleFullscreen,
    setFullscreen,
    chatCollapsed: fullscreen,
    available,
    toggle,
    close,
    openPanel,
    setWidth,
    observeContainer,
    headerPanel: {
      label: secondaryLabel,
      count: secondaryCount,
      open,
      enabled: available,
      onToggle: toggle,
    },
  };
}

export interface WorkspaceShellProps {
  primary: ReactNode;
  secondary?: ReactNode;
  panel: WorkspacePanelState;
  /** Barra inferiore su telefono (pagine esclusive). */
  mobileTabBar?: ReactNode;
}

/**
 * Contenitore del workspace, in tre modalità:
 *
 * - **telefono (<768 px)**: pagine esclusive. Non esiste un pannello sopra la chat: la
 *   libreria occupa la pagina, e si torna alla chat dal segmented o dalla barra in basso.
 * - **tablet (768–1199 px)**: due colonne con pannello stretto (fino al 50%).
 * - **desktop (≥1200 px)**: pannello trascinabile fino all'80%, chat mai sotto i 320 px;
 *   oltre l'85% la libreria va a tutto schermo (reversibile: la barra resta).
 */
export function WorkspaceShell({
  primary,
  secondary,
  panel,
  mobileTabBar,
}: WorkspaceShellProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragging = useRef(false);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() =>
      panel.observeContainer(el.clientWidth),
    );
    observer.observe(el);
    panel.observeContainer(el.clientWidth);
    return () => observer.disconnect();
  }, [panel]);

  useEffect(() => {
    if (!panel.open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (panel.fullscreen) panel.setFullscreen(false);
        else panel.close();
        return;
      }
      // `F`: espande/riduce la libreria a tutto schermo.
      const target = event.target as HTMLElement | null;
      const typing =
        target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA");
      if (!typing && (event.key === "f" || event.key === "F")) {
        event.preventDefault();
        panel.toggleFullscreen();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panel]);

  const { layout, mode, open, fullscreen } = panel;
  const exclusive = mode === "exclusive";
  const hasSecondary = Boolean(secondary);
  const showSecondary = hasSecondary && open && layout !== "tabs";
  const fullScreen = !exclusive && layout === "focus" && fullscreen;
  const draggable = !exclusive && layout === "focus";

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!draggable) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragging.current = true;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    panel.setWidth(rect.right - event.clientX);
  };

  const stopDrag = () => {
    dragging.current = false;
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
  };

  const onHandleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = 20;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      panel.setWidth(panel.width + step);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      panel.setWidth(panel.width - step);
    } else if (event.key === "Home") {
      event.preventDefault();
      panel.setWidth(PANEL_MIN);
    } else if (event.key === "End") {
      event.preventDefault();
      panel.setWidth(panel.maxWidth);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-canvas">
      <div
        ref={containerRef}
        className="relative flex min-h-0 flex-1 overflow-hidden overscroll-contain"
      >
        {/* Telefono: una pagina per volta. Nessun pop-up sopra la chat. */}
        {exclusive ? (
          showSecondary ? (
            <section className="flex min-h-0 w-full flex-1 flex-col bg-surface">
              {secondary}
            </section>
          ) : (
            <section className="flex min-h-0 w-full flex-1 flex-col">
              {primary}
            </section>
          )
        ) : layout === "tabs" ? (
          <>
            <section
              className={cn(
                "min-h-0 flex-1 flex-col",
                showSecondary ? "hidden" : "flex",
              )}
            >
              {primary}
            </section>
            {showSecondary ? (
              <section className="flex min-h-0 flex-1 flex-col bg-surface">
                {secondary}
              </section>
            ) : null}
          </>
        ) : (
          <>
            <section
              className={cn(
                "min-h-0 flex-col",
                layout === "split" ? "flex flex-1" : "flex",
                fullScreen && "hidden",
              )}
              style={
                layout === "focus" && !fullScreen
                  ? { flex: "1 1 0%", minWidth: 0 }
                  : undefined
              }
            >
              <div
                className={cn(
                  "flex min-h-0 w-full flex-1 flex-col",
                  layout === "focus" &&
                    (showSecondary
                      ? "mx-auto w-full"
                      : "mx-auto w-full max-w-[var(--ui-reading-wide)]"),
                )}
              >
                {primary}
              </div>
            </section>

            {showSecondary ? (
              <>
                {draggable ? (
                  <div
                    role="separator"
                    aria-label={t("common.resizePanel")}
                    aria-orientation="vertical"
                    aria-valuenow={panel.width}
                    aria-valuemin={PANEL_MIN}
                    aria-valuemax={panel.maxWidth}
                    tabIndex={0}
                    onPointerDown={onPointerDown}
                    onPointerMove={onPointerMove}
                    onPointerUp={stopDrag}
                    onPointerCancel={stopDrag}
                    onKeyDown={onHandleKeyDown}
                    className="group relative z-20 -mr-3 w-3 shrink-0 cursor-col-resize touch-none"
                  >
                    <span className="absolute inset-y-0 left-1/2 w-1.5 -translate-x-1/2 rounded-full bg-transparent transition-colors group-hover:bg-strong group-focus-visible:bg-accent" />
                  </div>
                ) : null}

                <section
                  className={cn(
                    "flex min-h-0 shrink-0 flex-col overflow-hidden bg-surface",
                    layout === "split" && "w-[45%]",
                    !overlaylessBorderless(mode) && "border-l border-subtle",
                  )}
                  style={
                    layout === "split"
                      ? undefined
                      : {
                          width: fullScreen ? "100%" : `${panel.width}px`,
                          maxWidth: "100%",
                        }
                  }
                >
                  {secondary}
                </section>
              </>
            ) : null}
          </>
        )}
      </div>

      {mobileTabBar}
    </div>
  );
}

/** Sul telefono non c'è bordo: la libreria è una pagina, non una colonna accanto. */
function overlaylessBorderless(mode: WorkspaceMode): boolean {
  return mode === "exclusive";
}
