import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AuthProvider } from "@/core/auth/AuthContext";
import { ThemeProvider } from "@/core/theme/ThemeProvider";
import { WidgetShell } from "../WidgetShell";
import { normalizeOpenUiSpec } from "../normalizeSpec";

const { default: OpenUIRenderer } = await import("../OpenUIRenderer");

let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

async function flush(ms = 40) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

describe("normalizeOpenUiSpec (OverviewCardItem)", () => {
  test("inserisce id sintetico quando OverviewCardItem omette la stringa iniziale", () => {
    const legacy = [
      'k1 = OverviewCardItem(IconText(Icon("library", "text"), "neutral", "m", "Libri", "totale", false, "horizontal"), MetricIndicatorInline("12"))',
      'k2top = IconText(Icon("check", "text"), "neutral", "m", "Letti", "anno", false, "horizontal")',
      'k2metric = MetricIndicatorInline("5")',
      "k2 = OverviewCardItem(k2top, k2metric)",
      'k3 = OverviewCardItem("gia-ok", k2top, k2metric)',
      'note = TextContent("OverviewCardItem(IconText(\\"finto\\"))")',
    ].join("\n");

    const normalized = normalizeOpenUiSpec(legacy);
    expect(normalized).toContain('OverviewCardItem("overview-1", IconText(');
    expect(normalized).toContain('OverviewCardItem("overview-2", k2top, k2metric)');
    expect(normalized).toContain('OverviewCardItem("gia-ok", k2top, k2metric)');
    expect(normalized).toContain('TextContent("OverviewCardItem(IconText(\\"finto\\"))")');
  });

  test("OpenUIRenderer disegna il widget legacy senza errori in console né onParseError", async () => {
    const spec = `root = Card([head, kpis])
head = CardHeader("Libreria", "Riepilogo")
kpis = OverviewCardBlock([kpiTotal, kpiRead, kpiQueue], "grid", true)
kpiTotal = OverviewCardItem(IconText(Icon("library", "text"), "neutral", "m", "Libri in libreria", "totale", false, "horizontal"), MetricIndicatorInline("12"))
kpiRead = OverviewCardItem(IconText(Icon("check", "text"), "neutral", "m", "Letti", "quest'anno", false, "horizontal"), MetricIndicatorInline("5"))
kpiQueue = OverviewCardItem(IconText(Icon("bookmark", "text"), "neutral", "m", "Da leggere", "in coda", false, "horizontal"), MetricIndicatorInline("7"))`;

    const errors: string[] = [];
    let successCount = 0;
    const consoleErrOrig = console.error;
    const loggedErrors: string[] = [];
    console.error = (...args: unknown[]) => {
      loggedErrors.push(args.map(String).join(" "));
    };

    try {
      const host = document.createElement("div");
      document.body.appendChild(host);
      root = createRoot(host);
      act(() => {
        root!.render(
          <AuthProvider>
            <ThemeProvider>
              <OpenUIRenderer
                response={spec}
                onParseError={(msg) => errors.push(msg)}
                onParseSuccess={() => {
                  successCount += 1;
                }}
              />
            </ThemeProvider>
          </AuthProvider>,
        );
      });
      await flush();

      expect(errors).toEqual([]);
      expect(successCount >= 1).toBe(true);
      expect(loggedErrors.filter((line) => line.includes("[openui]"))).toEqual([]);
      expect(host.textContent).toContain("Libri in libreria");
      expect(host.textContent).toContain("12");
      expect(host.textContent).toContain("Letti");
      expect(host.textContent).toContain("Da leggere");
    } finally {
      console.error = consoleErrOrig;
    }
  });

  test("WidgetShell e containment CSS mantengono i widget contenuti e le tabelle scorrevoli su mobile", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root!.render(
        <WidgetShell variant="message">
          <div>contenuto</div>
        </WidgetShell>,
      );
    });
    const shell = host.querySelector("[data-widget-shell='message']") as HTMLElement;
    expect(shell.className).toContain("min-w-0");
    expect(shell.className).toContain("w-full");
    expect(shell.className).toContain("p-3");

    const css = readFileSync(
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../theme/openui-containment.css"),
      "utf8",
    );
    expect(css).toContain("overflow-x: auto");
    expect(css).not.toContain("table-layout: fixed");
  });
});
