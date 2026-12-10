// PROTOTIPO — usa e getta. Non fa parte del prodotto: risponde alla domanda
// «che cosa deve sembrare?». Si monta su /prototype, fuori dall'autenticazione,
// con dati finti, per poter essere guardato dal telefono senza login.
//
//   /prototype?variant=A|B|C&theme=light|dark&surface=launcher|books
//
// Le tre varianti vivono in variantA/, variantB/, variantC/ e sono
// intercambiabili: stessa interfaccia, struttura visiva diversa.

import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { VariantBooks as Books1, VariantLauncher as Launcher1 } from "./variantA1";
import { VariantBooks as Books2, VariantLauncher as Launcher2 } from "./variantA2";
import { VariantBooks as Books3, VariantLauncher as Launcher3 } from "./variantA3";
import { VariantBooks as BooksA, VariantLauncher as LauncherA } from "./variantA";
import { VariantBooks as BooksB, VariantLauncher as LauncherB } from "./variantB";

type VariantId = "A" | "B" | "A1" | "A2" | "A3";
type Surface = "launcher" | "books";

const VARIANTS: Record<VariantId, { label: string; Launcher: typeof LauncherA; Books: typeof BooksA }> = {
  A: { label: "A · arioso", Launcher: LauncherA, Books: BooksA },
  B: { label: "B · editoriale", Launcher: LauncherB, Books: BooksB },
  A1: { label: "A1 · tono su tono", Launcher: Launcher1, Books: Books1 },
  A2: { label: "A2 · carta morbida", Launcher: Launcher2, Books: Books2 },
  A3: { label: "A3 · capsule", Launcher: Launcher3, Books: Books3 },
};

const VARIANT_IDS = Object.keys(VARIANTS) as VariantId[];

export function PrototypeRoute() {
  const [params, setParams] = useSearchParams();
  const variant = (params.get("variant")?.toUpperCase() ?? "A") as VariantId;
  const theme = (params.get("theme") ?? "light") as "light" | "dark";
  const surface = (params.get("surface") ?? "books") as Surface;
  const [barOpen, setBarOpen] = useState(true);

  const current = VARIANTS[variant] ?? VARIANTS.A;
  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) next.set(k, v);
    setParams(next, { replace: true });
  };

  const Surface = surface === "launcher" ? current.Launcher : current.Books;

  return (
    <div data-theme={theme} className="relative min-h-[100dvh] bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <div className={barOpen ? "pb-24" : ""}>
        <Surface theme={theme} />
      </div>

      {/* Barra flottante del prototipo: non fa parte del design. */}
      {barOpen ? (
        <div className="fixed inset-x-0 bottom-0 z-50 border-t border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 pb-[calc(0.5rem+env(safe-area-inset-bottom))] pt-2">
          <div className="mx-auto flex max-w-3xl flex-col gap-2">
            <div className="flex gap-1.5">
              {VARIANT_IDS.map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => set({ variant: id })}
                  className={[
                    "flex-1 rounded-lg px-2 py-2 text-[11px] font-medium leading-tight",
                    id === variant
                      ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                      : "border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]",
                  ].join(" ")}
                >
                  {VARIANTS[id].label}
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
                    "rounded-md px-2 py-1 text-[11px]",
                    s === surface
                      ? "bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                      : "text-[var(--text-muted)]",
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
                    "rounded-md px-2 py-1 text-[11px]",
                    t === theme
                      ? "bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                      : "text-[var(--text-muted)]",
                  ].join(" ")}
                >
                  {t === "light" ? "Chiaro" : "Scuro"}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setBarOpen(false)}
                aria-label="Nascondi la barra del prototipo"
                className="ml-1 rounded-md px-2 py-1 text-[11px] text-[var(--text-muted)]"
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
          prototipo · {variant}
        </button>
      )}
    </div>
  );
}
