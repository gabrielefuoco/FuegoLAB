// PROTOTIPO — usa e getta. Non fa parte del prodotto.
//
// Due assi indipendenti, perché sono due decisioni diverse:
//   style  = A1 | A2        → la veste visiva (entrambe approvate)
//   layout = split | focus | rail | tabs → come si dividono chat e libreria
//
//   /prototype?style=A2&layout=focus&surface=books&theme=light
//
// `layout=split` usa il layout già costruito dentro la variante di stile.
// Gli altri layout sono shell separate: rispondono alla domanda «come do
// priorità alla chat e faccio arretrare la parte laterale?».
//
// A3 è stata scartata per i colori; la sua forma a pillole è stata adottata
// dentro le shell come controllo morbido.

import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ShellFocus, ShellRail, ShellTabs } from "./shells";
import { VariantBooks as Books1, VariantLauncher as Launcher1 } from "./variantA1";
import { VariantBooks as Books2, VariantLauncher as Launcher2 } from "./variantA2";
import { VariantBooks as BooksM, VariantLauncher as LauncherM } from "./variantM";

type StyleId = "A1" | "A2" | "M";
type LayoutId = "split" | "focus" | "rail" | "tabs";
type Surface = "launcher" | "books";

const STYLES: Record<StyleId, { label: string; Launcher: typeof Launcher1; Books: typeof Books1 }> = {
  A1: { label: "A1 · tono su tono", Launcher: Launcher1, Books: Books1 },
  A2: { label: "A2 · carta morbida", Launcher: Launcher2, Books: Books2 },
  M: { label: "M · A3 forma + A2 colori", Launcher: LauncherM, Books: BooksM },
};

const LAYOUTS: Record<LayoutId, { label: string }> = {
  split: { label: "attuale · affiancate" },
  focus: { label: "focus · a scomparsa" },
  rail: { label: "rail · striscia" },
  tabs: { label: "schede · una alla volta" },
};

const STYLE_IDS = Object.keys(STYLES) as StyleId[];
const LAYOUT_IDS = Object.keys(LAYOUTS) as LayoutId[];

export function PrototypeRoute() {
  const [params, setParams] = useSearchParams();
  const style = (params.get("style")?.toUpperCase() ?? "A2") as StyleId;
  const layout = (params.get("layout") ?? "focus") as LayoutId;
  const theme = (params.get("theme") ?? "light") as "light" | "dark";
  const surface = (params.get("surface") ?? "books") as Surface;
  const [barOpen, setBarOpen] = useState(true);

  const current = STYLES[style] ?? STYLES.A2;
  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) next.set(k, v);
    setParams(next, { replace: true });
  };

  const body = (() => {
    if (surface === "launcher") return <current.Launcher theme={theme} />;
    // Le shell usano la palette base: il mix M condivide i colori di A2.
    // La composizione «M + shell scelta» si fa al restyle (ticket 105), non qui.
    const shellStyle: "A1" | "A2" = style === "A1" ? "A1" : "A2";
    if (layout === "focus") return <ShellFocus theme={theme} style={shellStyle} />;
    if (layout === "rail") return <ShellRail theme={theme} style={shellStyle} />;
    if (layout === "tabs") return <ShellTabs theme={theme} style={shellStyle} />;
    return <current.Books theme={theme} />;
  })();

  return (
    <div data-theme={theme} className="relative min-h-[100dvh] bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <div className="pb-32">{body}</div>

      {barOpen ? (
        <div className="fixed inset-x-0 bottom-0 z-50 border-t border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 pb-[calc(0.5rem+env(safe-area-inset-bottom))] pt-2">
          <div className="mx-auto flex max-w-4xl flex-col gap-2">
            <div className="flex gap-1.5">
              {STYLE_IDS.map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => set({ style: id })}
                  className={[
                    "flex-1 rounded-full px-2 py-2 text-[11px] font-medium leading-tight",
                    id === style
                      ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                      : "border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]",
                  ].join(" ")}
                >
                  {STYLES[id].label}
                </button>
              ))}
            </div>
            <div className="flex gap-1.5">
              {LAYOUT_IDS.map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => set({ layout: id, surface: "books" })}
                  className={[
                    "flex-1 rounded-full px-1.5 py-2 text-[10px] font-medium leading-tight",
                    id === layout
                      ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] ring-1 ring-[var(--accent)]"
                      : "text-[var(--text-muted)]",
                  ].join(" ")}
                >
                  {LAYOUTS[id].label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Schermata</span>
              {(["launcher", "books"] as Surface[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => set({ surface: s })}
                  className={[
                    "rounded-full px-2.5 py-1 text-[11px]",
                    s === surface ? "bg-[var(--bg-elevated)] text-[var(--text-primary)]" : "text-[var(--text-muted)]",
                  ].join(" ")}
                >
                  {s === "launcher" ? "Launcher" : "Libri"}
                </button>
              ))}
              <span className="ml-auto text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Tema</span>
              {(["light", "dark"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => set({ theme: t })}
                  className={[
                    "rounded-full px-2.5 py-1 text-[11px]",
                    t === theme ? "bg-[var(--bg-elevated)] text-[var(--text-primary)]" : "text-[var(--text-muted)]",
                  ].join(" ")}
                >
                  {t === "light" ? "Chiaro" : "Scuro"}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setBarOpen(false)}
                aria-label="Nascondi la barra"
                className="ml-1 rounded-full px-2 py-1 text-[11px] text-[var(--text-muted)]"
              >
                ✕
              </button>
            </div>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setBarOpen(true)}
          className="fixed bottom-3 right-3 z-50 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-[11px] text-[var(--text-secondary)]"
        >
          prototipo · {layout}
        </button>
      )}
    </div>
  );
}
