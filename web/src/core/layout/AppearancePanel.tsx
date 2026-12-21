import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { t } from "@/core/i18n/strings.it";
import {
  accentTokens,
  BG_STOPS,
  bgStop,
  surfaceTokens,
  useAppearance,
} from "@/core/theme";
import { Button, cn, ResponsiveSheet, useToast } from "@/core/ui";
import { Switch } from "@/core/ui/shadcn/switch";

export interface AppearancePanelProps {
  open: boolean;
  onClose: () => void;
}

const DRAG_ATTR = "data-appearance-dragging";

/**
 * Pannello Aspetto (D3, D4, D9, T05).
 *
 * Vive in `ResponsiveSheet` (bottom sheet su telefono, pannello destro su desktop) e si apre
 * **solo da Impostazioni** (`SettingsDialog` e dialog ingranaggio della Home).
 *
 * - Sfondo: cursore 0–9 con tacche nominate e salto di polarità visibile fra 4 e 5.
 * - Accento: cursore tinta 0–360 su gradiente derivato dal motore + toggle Mono/Inchiostro.
 * - Segui il sistema: interruttore che ricorda due posizioni (chiara e scura).
 * - Striscia dei 5 toni (`softer`, `soft`, `border`, `accent`, `ink`) + anteprima live.
 * - Reset nella testata interna con toast di conferma.
 * - Durante il drag dei cursori il backdrop del foglio diventa quasi trasparente per far
 *   vedere l'app aggiornarsi live sotto.
 */
export function AppearancePanel({ open, onClose }: AppearancePanelProps) {
  const {
    appearance,
    stop,
    setBgStop,
    setHue,
    setMono,
    setSystemOn,
    setLightStop,
    setDarkStop,
    reset,
  } = useAppearance();
  const { showToast } = useToast();
  const [dragging, setDragging] = useState(false);

  const stopDragging = useCallback(() => {
    setDragging(false);
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return;
    if (dragging) {
      document.body.setAttribute(DRAG_ATTR, "true");
    } else {
      document.body.removeAttribute(DRAG_ATTR);
    }
    return () => {
      document.body.removeAttribute(DRAG_ATTR);
    };
  }, [dragging]);

  useEffect(() => {
    if (!dragging) return;
    const onEnd = () => stopDragging();
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
    window.addEventListener("blur", onEnd);
    return () => {
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      window.removeEventListener("blur", onEnd);
    };
  }, [dragging, stopDragging]);

  useEffect(() => {
    if (!open) setDragging(false);
  }, [open]);

  const surf = useMemo(() => surfaceTokens(stop.index), [stop.index]);
  const acc = useMemo(
    () => accentTokens(appearance.hue, surf, appearance.mono),
    [appearance.hue, surf, appearance.mono],
  );

  // Binario sfondo: riflette esattamente gli hex dei 10 stop con salto netto fra 4 e 5.
  const bgTrackGradient = useMemo(() => {
    const stops = BG_STOPS.map((s) => {
      const pct = (s.index / (BG_STOPS.length - 1)) * 100;
      return `${s.hex} ${pct.toFixed(1)}%`;
    });
    return `linear-gradient(to right, ${stops.join(", ")})`;
  }, []);

  // Binario tinta: campionamento dello stesso motore `accentTokens` per la polarità attiva.
  const hueTrackGradient = useMemo(() => {
    const steps = 12;
    const stops: string[] = [];
    for (let i = 0; i <= steps; i += 1) {
      const h = Math.round((i / steps) * 360);
      const hex = accentTokens(h, surf, false).accent;
      const pct = (i / steps) * 100;
      stops.push(`${hex} ${pct.toFixed(1)}%`);
    }
    return `linear-gradient(to right, ${stops.join(", ")})`;
  }, [surf]);

  const handleStopChange = useCallback(
    (raw: number) => {
      const clamped = Math.max(0, Math.min(BG_STOPS.length - 1, Math.round(raw)));
      if (appearance.systemOn) {
        if (stop.isDark) {
          setDarkStop(Math.max(5, Math.min(9, clamped)));
        } else {
          setLightStop(Math.max(0, Math.min(4, clamped)));
        }
        return;
      }
      setBgStop(clamped);
    },
    [appearance.systemOn, stop.isDark, setBgStop, setLightStop, setDarkStop],
  );

  const handleHueChange = useCallback(
    (raw: number) => {
      if (appearance.mono) setMono(false);
      setHue(raw);
    },
    [appearance.mono, setHue, setMono],
  );

  const handleReset = useCallback(() => {
    reset();
    showToast(t("appearance.resetToast"));
  }, [reset, showToast]);

  const lightLabel = bgStop(appearance.lightStop).label;
  const darkLabel = bgStop(appearance.darkStop).label;

  const toneSwatches = [
    { key: "softer", label: t("appearance.toneSofter"), color: acc.softer },
    { key: "soft", label: t("appearance.toneSoft"), color: acc.soft },
    { key: "border", label: t("appearance.toneBorder"), color: acc.border },
    { key: "accent", label: t("appearance.toneAccent"), color: acc.accent },
    { key: "ink", label: t("appearance.toneInk"), color: acc.ink },
  ] as const;

  return (
    <ResponsiveSheet
      open={open}
      onClose={onClose}
      title={t("appearance.title")}
      subtitle={t("appearance.subtitle")}
    >
      <style>{APPEARANCE_SLIDER_CSS}</style>

      <div className="space-y-6 pb-2">
        {/* Testata interna: azione di testo Reset */}
        <div className="flex items-center justify-between gap-2 border-b border-subtle pb-3">
          <div className="flex items-center gap-2 text-meta text-secondary">
            <span>{stop.isDark ? t("appearance.polarityDark") : t("appearance.polarityLight")}</span>
            <span className="text-muted">·</span>
            <span className="text-data text-primary">{stop.label}</span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleReset}
            aria-label={t("appearance.resetAria")}
          >
            {t("appearance.reset")}
          </Button>
        </div>

        {/* 1. Sfondo (10 posizioni) */}
        <section className="space-y-3" aria-label={t("appearance.bgLabel")}>
          <div className="flex items-baseline justify-between gap-2">
            <label htmlFor="appearance-bg-slider" className="text-body font-medium text-primary">
              {t("appearance.bgLabel")}
            </label>
            <span className="text-data text-secondary">
              {stop.index} · {stop.label} · {stop.hex}
            </span>
          </div>

          <div className="relative">
            {/* Tacca visibile del salto di polarità a metà corsa (fra stop 4 e 5) */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 top-1/2 z-10 h-6 w-px -translate-x-1/2 -translate-y-1/2 bg-strong"
            />
            <input
              id="appearance-bg-slider"
              type="range"
              min={0}
              max={9}
              step={1}
              value={stop.index}
              onChange={(e) => handleStopChange(Number(e.target.value))}
              onPointerDown={() => setDragging(true)}
              onPointerUp={stopDragging}
              onPointerCancel={stopDragging}
              aria-label={t("appearance.bgSliderAria", {
                label: stop.label,
                index: stop.index,
              })}
              className="appearance-slider appearance-slider-bg w-full"
              style={{ "--track-bg": bgTrackGradient } as CSSProperties}
            />
          </div>

          {/* 10 tacche nominate / numerate */}
          <div className="grid grid-cols-10 gap-0.5" role="group" aria-label={t("appearance.bgLabel")}>
            {BG_STOPS.map((s) => {
              const active = s.index === stop.index;
              const inactiveSide = appearance.systemOn && s.isDark !== stop.isDark;
              return (
                <button
                  key={s.index}
                  type="button"
                  disabled={inactiveSide}
                  aria-label={t("appearance.bgStopAria", { label: s.label })}
                  aria-pressed={active}
                  title={s.label}
                  onClick={() => handleStopChange(s.index)}
                  className={cn(
                    "tap-target flex min-h-8 flex-col items-center justify-center rounded-control py-1 transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)]",
                    active
                      ? "bg-accent-soft text-accent-ink font-medium"
                      : "text-muted hover:bg-elevated hover:text-primary",
                    inactiveSide && "cursor-not-allowed opacity-35 hover:bg-transparent hover:text-muted",
                  )}
                >
                  <span className="text-data leading-none">{s.index}</span>
                </button>
              );
            })}
          </div>

          {/* Segui il sistema */}
          <div className="flex items-center justify-between gap-3 border-t border-subtle pt-3">
            <div className="min-w-0">
              <div className="text-body text-primary">{t("appearance.followSystem")}</div>
              <p className="text-meta text-secondary">
                {appearance.systemOn
                  ? t("appearance.followSystemOnHint", {
                      light: lightLabel,
                      dark: darkLabel,
                    })
                  : t("appearance.followSystemOffHint")}
              </p>
            </div>
            <Switch
              checked={appearance.systemOn}
              onCheckedChange={setSystemOn}
              aria-label={t("appearance.followSystem")}
            />
          </div>
        </section>

        {/* 2. Accento (tinta 0–360 + Mono) */}
        <section className="space-y-3 border-t border-subtle pt-4" aria-label={t("appearance.accentLabel")}>
          <div className="flex items-baseline justify-between gap-2">
            <label htmlFor="appearance-hue-slider" className="text-body font-medium text-primary">
              {t("appearance.accentLabel")}
            </label>
            <span className="text-data text-secondary">
              {appearance.mono
                ? t("appearance.monoActive")
                : `${appearance.hue}° · ${acc.accent}`}
            </span>
          </div>

          <input
            id="appearance-hue-slider"
            type="range"
            min={0}
            max={360}
            step={1}
            value={appearance.hue}
            onChange={(e) => handleHueChange(Number(e.target.value))}
            onPointerDown={() => setDragging(true)}
            onPointerUp={stopDragging}
            onPointerCancel={stopDragging}
            aria-label={t("appearance.accentSliderAria", { hue: appearance.hue })}
            className={cn(
              "appearance-slider appearance-slider-hue w-full",
              appearance.mono && "opacity-45",
            )}
            style={{ "--track-bg": hueTrackGradient } as CSSProperties}
          />

          <div className="flex items-center justify-between gap-3 pt-1">
            <div className="min-w-0">
              <div className="text-body text-primary">{t("appearance.monoLabel")}</div>
              <p className="text-meta text-secondary">{t("appearance.monoHint")}</p>
            </div>
            <Switch
              checked={appearance.mono}
              onCheckedChange={setMono}
              aria-label={t("appearance.monoLabel")}
            />
          </div>
        </section>

        {/* 3. Striscia dei 5 toni */}
        <section className="space-y-2 border-t border-subtle pt-4" aria-label={t("appearance.tonesLabel")}>
          <div className="text-meta font-medium text-secondary">
            {t("appearance.tonesLabel")}
          </div>
          <div className="grid grid-cols-5 gap-2">
            {toneSwatches.map((swatch) => (
              <div key={swatch.key} className="flex flex-col items-center gap-1">
                <div
                  className="h-8 w-full rounded-badge border border-subtle"
                  style={{ backgroundColor: swatch.color }}
                  aria-hidden="true"
                />
                <span className="text-micro text-muted">{swatch.label}</span>
              </div>
            ))}
          </div>
        </section>

        {/* 4. Anteprima live */}
        <section className="space-y-2 border-t border-subtle pt-4" aria-label={t("appearance.previewLabel")}>
          <div className="text-meta font-medium text-secondary">
            {t("appearance.previewLabel")}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-subtle bg-canvas p-3">
            <span className="inline-flex items-center rounded-badge border border-accent-border bg-accent-soft px-2 py-0.5 text-micro font-medium text-accent-ink">
              {t("appearance.previewBadge")}
            </span>
            <div className="flex items-center gap-2">
              <Button type="button" variant="secondary" size="sm">
                {t("appearance.previewSecondary")}
              </Button>
              <button
                type="button"
                className="tap-target inline-flex h-8 items-center justify-center rounded-control bg-accent px-3 text-meta font-medium text-accent-on transition-opacity duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:opacity-90"
              >
                {t("appearance.previewPrimary")}
              </button>
            </div>
          </div>
        </section>
      </div>
    </ResponsiveSheet>
  );
}

const APPEARANCE_SLIDER_CSS = `
.appearance-slider {
  -webkit-appearance: none;
  appearance: none;
  height: 44px;
  background: transparent;
  cursor: pointer;
}
.appearance-slider:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
  border-radius: var(--radius-control);
}
.appearance-slider::-webkit-slider-runnable-track {
  height: 12px;
  border-radius: var(--radius-badge);
  border: 1px solid var(--border-strong);
  background: var(--track-bg);
}
.appearance-slider::-moz-range-track {
  height: 12px;
  border-radius: var(--radius-badge);
  border: 1px solid var(--border-strong);
  background: var(--track-bg);
}
.appearance-slider-bg::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  height: 22px;
  width: 14px;
  margin-top: -6px;
  border-radius: var(--radius-badge);
  border: 2px solid var(--text-primary);
  background: var(--bg-surface);
  box-shadow: var(--shadow-soft);
}
.appearance-slider-bg::-moz-range-thumb {
  height: 22px;
  width: 14px;
  border-radius: var(--radius-badge);
  border: 2px solid var(--text-primary);
  background: var(--bg-surface);
  box-shadow: var(--shadow-soft);
}
.appearance-slider-hue::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  height: 22px;
  width: 22px;
  margin-top: -6px;
  border-radius: 9999px;
  border: 2px solid var(--text-primary);
  background: var(--accent);
  box-shadow: var(--shadow-soft);
}
.appearance-slider-hue::-moz-range-thumb {
  height: 22px;
  width: 22px;
  border-radius: 9999px;
  border: 2px solid var(--text-primary);
  background: var(--accent);
  box-shadow: var(--shadow-soft);
}
body[${DRAG_ATTR}="true"] [data-state="open"].bg-backdrop {
  opacity: 0.08;
  transition: opacity var(--motion-fast) var(--ease-out);
}
`;
