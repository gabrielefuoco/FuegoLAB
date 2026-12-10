// PROTOTIPO — usa e getta. Non fa parte del prodotto.
//
// Ora le scelte sono più chiare, quindi il confronto non è più un incrocio di assi:
// ogni voce è una **proposta coerente** (barra + comportamento del pannello).
//
//   /prototype?v=A22a&theme=light&surface=books
//
// Riferimenti (per non perdere il confronto): A2 split, A2 focus, M.
// Le proposte nuove: A22a, A22b, A22c — tutte derivate da A2 (colori) + A3 (pillole),
// con una top bar unificata e un pannello libreria più grande/regolabile.

import { useState, type ReactElement } from "react";
import { useSearchParams } from "react-router-dom";
import { ShellFocus } from "./shells";
import {
  VariantBooks as A22aBooks,
  VariantLauncher as A22aLauncher,
} from "./variantA22a";
import {
  VariantBooks as A22bBooks,
  VariantLauncher as A22bLauncher,
} from "./variantA22b";
import {
  VariantBooks as A22cBooks,
  VariantLauncher as A22cLauncher,
} from "./variantA22c";
import { VariantBooks as Books1, VariantLauncher as Launcher1 } from "./variantA1";
import { VariantBooks as Books2, VariantLauncher as Launcher2 } from "./variantA2";
import { VariantBooks as BooksM, VariantLauncher as LauncherM } from "./variantM";

type OptionId = "A2" | "A2focus" | "A1" | "M" | "A22a" | "A22b" | "A22c";
type Surface = "launcher" | "books";

interface Option {
  label: string;
  Launcher: typeof Launcher1;
  Body: (props: { theme: "light" | "dark" }) => ReactElement;
}

const OPTIONS: Record<OptionId, Option> = {
  A2: { label: "A2 · affiancate (riferimento)", Launcher: Launcher2, Body: Books2 },
  A2focus: {
    label: "A2 + focus (riferimento)",
    Launcher: Launcher2,
    Body: ({ theme }) => <ShellFocus theme={theme} style="A2" />,
  },
  A1: { label: "A1 · tono su tono (rif.)", Launcher: Launcher1, Body: Books1 },
  M: { label: "M · A3 forma + A2 colori (rif.)", Launcher: LauncherM, Body: BooksM },
  A22a: { label: "A2.2a · barra unica + pannello a scatti", Launcher: A22aLauncher, Body: A22aBooks },
  A22b: { label: "A2.2b · due fasce leggere + pannello trascinabile", Launcher: A22bLauncher, Body: A22bBooks },
  A22c: { label: "A2.2c · segmented in barra + foglio", Launcher: A22cLauncher, Body: A22cBooks },
};

const OPTION_IDS = Object.keys(OPTIONS) as OptionId[];

export function PrototypeRoute() {
  const [params, setParams] = useSearchParams();
  const option = (params.get("v") ?? "A22a") as OptionId;
  const theme = (params.get("theme") ?? "light") as "light" | "dark";
  const surface = (params.get("surface") ?? "books") as Surface;
  const [barOpen, setBarOpen] = useState(true);

  const current = OPTIONS[option] ?? OPTIONS.A22a;
  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) next.set(k, v);
    setParams(next, { replace: true });
  };

  const body =
    surface === "launcher" ? <current.Launcher theme={theme} /> : <current.Body theme={theme} />;

  return (
    <div
      data-theme={theme}
      className="relative min-h-[100dvh] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
    >
      <div className="pb-28">{body}</div>

      {barOpen ? (
        <div className="fixed inset-x-0 bottom-0 z-50 border-t border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 pb-[calc(0.5rem+env(safe-area-inset-bottom))] pt-2">
          <div className="mx-auto flex max-w-4xl flex-col gap-2">
            <select
              value={option}
              onChange={(e) => set({ v: e.target.value })}
              className="w-full rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-[12px] text-[var(--text-primary)]"
            >
              {OPTION_IDS.map((id) => (
                <option key={id} value={id}>
                  {OPTIONS[id].label}
                </option>
              ))}
            </select>
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Schermata</span>
              {(["launcher", "books"] as Surface[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => set({ surface: s })}
                  className={[
                    "rounded-full px-2.5 py-1 text-[11px]",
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
                    "rounded-full px-2.5 py-1 text-[11px]",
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
          prototipo
        </button>
      )}
    </div>
  );
}
