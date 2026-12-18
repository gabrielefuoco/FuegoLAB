"use client";

/**
 * Renderer OpenUI vero e proprio. **Solo questo modulo importa `@openuidev/*`**:
 * la libreria dei componenti (84, con i nostri override), il renderer e il tema. Sta
 * dietro un `React.lazy` in `WidgetRenderer`, così React + i componenti finiscono in un
 * chunk separato e il bundle d'ingresso non cresce.
 *
 * Non importare questo file direttamente da un componente della shell: usa
 * `<WidgetRenderer>`.
 */
import { useEffect, useState } from "react";
import "@openuidev/react-ui/layered/styles/index.css";
import { Renderer, type ActionEvent } from "@openuidev/react-lang";
import { ThemeProvider } from "@openuidev/react-ui";
import { useTheme } from "@/core/theme/ThemeProvider";
import { chartColors, chartPalette } from "./chartPalette";
import { chatLibrary } from "./libraryOverrides";
import { normalizeOpenUiSpec } from "./normalizeSpec";
import type { WidgetToolProvider } from "./toolProvider";

export interface OpenUIRendererProps {
  response: string;
  isStreaming?: boolean;
  onAction?: (event: ActionEvent) => void;
  onParseError?: (message: string) => void;
  onParseSuccess?: () => void;
  /** Risolve le `Query(...)` dello spec: passthrough al `toolProvider` del renderer. */
  toolProvider?: WidgetToolProvider;
}

/** L'accento attivo vive nel CSS (`[data-accent]`): lo leggo invece di duplicarlo in JS. */
function useAccentColor(dep: string): string | null {
  const [accent, setAccent] = useState<string | null>(null);

  useEffect(() => {
    const read = () => {
      for (const el of [document.documentElement, document.body]) {
        const value = getComputedStyle(el).getPropertyValue("--accent").trim();
        if (value) return value;
      }
      return null;
    };
    setAccent(read());
  }, [dep]);

  return accent;
}

export default function OpenUIRenderer({
  response,
  isStreaming = false,
  onAction,
  onParseError,
  onParseSuccess,
  toolProvider,
}: OpenUIRendererProps) {
  const { resolvedTheme } = useTheme();
  const mode = resolvedTheme === "dark" ? "dark" : "light";
  const accent = useAccentColor(mode);

  const palette = chartColors(chartPalette(accent, mode));

  return (
    <ThemeProvider
      mode={mode}
      lightTheme={chartColors(chartPalette(accent, "light"))}
      darkTheme={chartColors(chartPalette(accent, "dark"))}
      {...{ "data-openui-theme": mode }}
    >
      <div data-openui-theme={mode} className="min-w-0" data-palette={palette.barChartPalette?.join(",")}>
        <Renderer
          response={normalizeOpenUiSpec(response)}
          library={chatLibrary}
          isStreaming={isStreaming}
          {...(onAction ? { onAction } : {})}
          {...(toolProvider ? { toolProvider } : {})}
          onParseResult={(result) => {
            if (!result) return;
            const first = result.meta?.errors?.[0];
            if (first) {
              onParseError?.(first.message ?? String(first));
              return;
            }
            if (
              !isStreaming &&
              (result.meta?.statementCount ?? 0) > 0 &&
              !result.meta?.incomplete
            ) {
              onParseSuccess?.();
            }
          }}
        />
      </div>
    </ThemeProvider>
  );
}
