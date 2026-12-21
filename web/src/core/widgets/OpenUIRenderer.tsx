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
import "@openuidev/react-ui/layered/styles/index.css";
import { Renderer, type ActionEvent } from "@openuidev/react-lang";
import { ThemeProvider } from "@openuidev/react-ui";
import { useAppearance } from "@/core/theme/ThemeProvider";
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

export default function OpenUIRenderer({
  response,
  isStreaming = false,
  onAction,
  onParseError,
  onParseSuccess,
  toolProvider,
}: OpenUIRendererProps) {
  const { appearance, stop } = useAppearance();
  const mode = stop.isDark ? "dark" : "light";

  const palette = chartColors(
    chartPalette(appearance.hue, stop.index, appearance.mono),
  );

  return (
    <ThemeProvider
      mode={mode}
      lightTheme={chartColors(chartPalette(appearance.hue, 0, appearance.mono))}
      darkTheme={chartColors(chartPalette(appearance.hue, 5, appearance.mono))}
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
