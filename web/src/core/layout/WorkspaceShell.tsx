import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { cn } from "@/core/ui/cn";

/** Come l'app vuole dividere chat e parte secondaria. Dichiarato nel manifest, sovrascrivibile. */
export type WorkspaceLayout = "focus" | "split" | "tabs";

export const PANEL_MIN = 360;
export const PANEL_MAX = 960;
export const PANEL_DEFAULT = 560;

/** Sotto questa larghezza il pannello diventa overlay invece di restringere la chat. */
const OVERLAY_BELOW = 1024;
/** Oltre `min(900px, 65%)` dello spazio di lavoro la chat sparisce e il pannello prende tutto. */
const COLLAPSE_FRACTION = 0.65;
const COLLAPSE_MAX_PX = 900;
/** Per uscire dal collasso bisogna scendere sotto la soglia di un margine, per evitare sfarfallii. */
const HYSTERESIS_PX = 40;

const STORE_PREFIX = "pos:workspace:";

interface StoredPanel {
  open: boolean;
  width: number;
}

export function clampPanelWidth(px: number): number {
  if (!Number.isFinite(px)) return PANEL_DEFAULT;
  return Math.min(PANEL_MAX, Math.max(PANEL_MIN, Math.round(px)));
}

/** Larghezza oltre la quale la chat sparisce e il pannello prende tutto. */
export function collapseThreshold(containerWidth: number): number {
  return Math.min(COLLAPSE_MAX_PX, Math.round(containerWidth * COLLAPSE_FRACTION));
}

/** Decide il nuovo stato di collasso applicando l'isteresi (evita sfarfallii al bordo). */
export function nextCollapsed(params: {
  collapsed: boolean;
  width: number;
  threshold: number;
  open: boolean;
  layout: WorkspaceLayout;
  overlay: boolean;
}): boolean {
  const { collapsed, width, threshold, open, layout, overlay } = params;
  if (!open || layout !== "focus" || overlay) return false;
  if (!collapsed && width >= threshold) return true;
  if (collapsed && width < threshold - HYSTERESIS_PX) return false;
  return collapsed;
}

function readStored(appId: string): StoredPanel {
  try {
    const raw = localStorage.getItem(STORE_PREFIX + appId);
    if (!raw) return { open: false, width: PANEL_DEFAULT };
    const parsed = JSON.parse(raw) as Partial<StoredPanel>;
    return {
      open: typeof parsed.open === "boolean" ? parsed.open : false,
      width: clampPanelWidth(typeof parsed.width === "number" ? parsed.width : PANEL_DEFAULT),
    };
  } catch {
    return { open: false, width: PANEL_DEFAULT };
  }
}

export interface WorkspacePanelState {
  layout: WorkspaceLayout;
  /** Il pannello è aperto. */
  open: boolean;
  /** Larghezza richiesta / ricordata, in px. */
  width: number;
  /** Spazio disponibile misurato dal contenitore. */
  containerWidth: number;
  /** Larghezza oltre la quale scatta il tutto schermo. */
  threshold: number;
  /** La chat è nascosta perché il pannello ha superato la soglia. */
  chatCollapsed: boolean;
  /** Il pannello deve comportarsi da overlay (schermo stretto) invece che restringere la chat. */
  overlay: boolean;
  /** C'è una vista secondaria e il layout la prevede. */
  available: boolean;
  toggle: () => void;
  close: () => void;
  setWidth: (px: number) => void;
  /** Il contenitore comunica la propria larghezza (ResizeObserver). */
  observeContainer: (width: number) => void;
  /** Da passare ad `AppHeader`: `enabled` decide se mostrare il segmented. */
  headerPanel: {
    label: string;
    count?: number;
    open: boolean;
    enabled: boolean;
    onToggle: () => void;
  };
}

/**
 * Stato del pannello secondario: apertura, larghezza trascinabile con limiti, persistenza
 * per app, collasso automatico della chat oltre la soglia e passaggio a overlay sugli
 * schermi stretti.
 */
export function useWorkspacePanel(params: {
  appId: string;
  layout: WorkspaceLayout;
  hasSecondary: boolean;
  secondaryLabel: string;
  secondaryCount?: number;
}): WorkspacePanelState {
  const { appId, layout, hasSecondary, secondaryLabel, secondaryCount } = params;

  const initial = useRef<StoredPanel | null>(null);
  if (initial.current === null) initial.current = readStored(appId);

  const [open, setOpen] = useState(initial.current.open);
  const [width, setWidthState] = useState(initial.current.width);
  const [containerWidth, setContainerWidth] = useState(0);

  useEffect(() => {
    try {
      localStorage.setItem(STORE_PREFIX + appId, JSON.stringify({ open, width }));
    } catch {
      // storage non disponibile: lo stato resta in memoria
    }
  }, [appId, open, width]);

  const setWidth = useCallback((px: number) => setWidthState(clampPanelWidth(px)), []);
  const toggle = useCallback(() => setOpen((v) => !v), []);
  const close = useCallback(() => setOpen(false), []);
  const observeContainer = useCallback((w: number) => {
    setContainerWidth((prev) => (Math.abs(prev - w) < 1 ? prev : w));
  }, []);

  const measured = containerWidth > 0 ? containerWidth : 1280;
  const threshold = collapseThreshold(measured);
  const overlay = measured < OVERLAY_BELOW;
  const available = hasSecondary && layout !== "tabs";

  const [chatCollapsed, setChatCollapsed] = useState(false);

  useEffect(() => {
    if (containerWidth <= 0) return;
    if (!open || layout !== "focus" || overlay) {
      setChatCollapsed(false);
      return;
    }
    setChatCollapsed((prev) =>
      nextCollapsed({ collapsed: prev, width, threshold, open, layout, overlay }),
    );
  }, [containerWidth, open, layout, overlay, width, threshold]);

  return {
    layout,
    open,
    width,
    containerWidth: measured,
    threshold,
    chatCollapsed,
    overlay,
    available,
    toggle,
    close,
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
  /** Barra inferiore su mobile (le app che usano `tabs`). */
  mobileTabBar?: ReactNode;
}

/**
 * Contenitore del workspace. Tre layout, un pannello trascinabile con soglia.
 *
 * - `focus`: la chat è una colonna di lettura centrata; il pannello si apre a fianco e la
 *   RESTRINGE. Oltre `threshold` la chat sparisce e il pannello prende tutto lo spazio;
 *   tornando sotto la soglia ricompare. Sempre reversibile con la maniglia o `Esc`.
 * - `split`: entrambi visibili, pannello a larghezza fissa. Layout «rigido».
 * - `tabs`: una vista per volta, nessun affiancamento.
 */
export function WorkspaceShell({ primary, secondary, panel, mobileTabBar }: WorkspaceShellProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragging = useRef(false);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => panel.observeContainer(el.clientWidth));
    observer.observe(el);
    panel.observeContainer(el.clientWidth);
    return () => observer.disconnect();
  }, [panel]);

  useEffect(() => {
    if (!panel.open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") panel.close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panel]);

  const { layout, overlay, chatCollapsed, open } = panel;
  const showSecondary = Boolean(secondary) && open && layout !== "tabs";
  const fullScreen = layout === "focus" && chatCollapsed && !overlay;
  const panelWidth = fullScreen ? "100%" : overlay ? "min(88vw, 420px)" : `${panel.width}px`;

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (layout !== "focus" || overlay) return;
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
      panel.setWidth(PANEL_MAX);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-[var(--bg-canvas)]">
      <div ref={containerRef} className="relative flex min-h-0 flex-1 overflow-hidden">
        {layout === "tabs" ? (
          <>
            <section
              className={cn("min-h-0 flex-1 flex-col", open && secondary ? "hidden" : "flex")}
            >
              {primary}
            </section>
            {secondary && open ? (
              <section className="flex min-h-0 flex-1 flex-col">{secondary}</section>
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
              style={layout === "focus" && !fullScreen ? { flex: "1 1 0%" } : undefined}
            >
              <div
                className={cn(
                  "flex min-h-0 w-full flex-1 flex-col",
                  layout === "focus" &&
                    // Con la libreria aperta la chat usa TUTTO il pannello che le resta;
                    // da sola si ferma a una misura di lettura generosa, non a 72ch.
                    (showSecondary ? "mx-auto w-full" : "mx-auto w-full max-w-[var(--ui-reading-wide)]"),
                )}
              >
                {primary}
              </div>
            </section>

            {showSecondary ? (
              <>
                {layout === "focus" && !overlay ? (
                  <div
                    role="separator"
                    aria-label="Ridimensiona il pannello"
                    aria-orientation="vertical"
                    aria-valuenow={panel.width}
                    aria-valuemin={PANEL_MIN}
                    aria-valuemax={PANEL_MAX}
                    tabIndex={0}
                    onPointerDown={onPointerDown}
                    onPointerMove={onPointerMove}
                    onPointerUp={stopDrag}
                    onPointerCancel={stopDrag}
                    onKeyDown={onHandleKeyDown}
                    className="group relative z-20 -mr-3 w-3 shrink-0 cursor-col-resize touch-none"
                  >
                    <span className="absolute inset-y-0 left-1/2 w-1.5 -translate-x-1/2 rounded-full bg-transparent transition-colors group-hover:bg-[var(--border-strong)] group-focus-visible:bg-[var(--accent)]" />
                  </div>
                ) : null}

                <section
                  className={cn(
                    "flex min-h-0 shrink-0 flex-col overflow-hidden bg-[var(--bg-surface)]",
                    layout === "split" && "w-[45%]",
                    // Il pannello è una cornice, non una striscia incollata al bordo: raggi,
                    // anello hairline e ombra danno la profondità che la riga secca non aveva.
                    overlay
                      ? "absolute inset-y-2 right-2 z-30 rounded-[var(--radius-panel)] shadow-[var(--panel-shadow)] ring-1 ring-[var(--panel-ring)]"
                      : "my-2 mr-2 rounded-[var(--radius-panel)] shadow-[var(--panel-shadow)] ring-1 ring-[var(--panel-ring)]",
                  )}
                  style={{ width: layout === "split" ? undefined : panelWidth }}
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
