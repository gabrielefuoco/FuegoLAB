import "@/core/ui/__tests__/dom";
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { t } from "@/core/i18n/strings.it";
import { preloadWidgets, shouldPreloadWidgets } from "../preload";
import { WidgetRenderer } from "../WidgetRenderer";

describe("shouldPreloadWidgets (gating sulla capability ui)", () => {
  test("true quando l'app dichiara (o eredita dal default) la superficie generata", () => {
    expect(shouldPreloadWidgets({ ui: { library: "chat", preset: "minimal" } })).toBe(true);
    // Default documentato in shared/plugin.ts: nessuna dichiarazione = ui acceso.
    expect(shouldPreloadWidgets({})).toBe(true);
  });

  test("false con ui: false e senza capability", () => {
    expect(shouldPreloadWidgets({ ui: false })).toBe(false);
    expect(shouldPreloadWidgets(null)).toBe(false);
    expect(shouldPreloadWidgets(undefined)).toBe(false);
  });
});

describe("preloadWidgets", () => {
  test("importa OpenUIRenderer una volta sola (promise in cache)", async () => {
    const first = preloadWidgets();
    const second = preloadWidgets();
    expect(second).toBe(first);
    const mod = await first;
    expect(typeof mod.default).toBe("function");
    expect(preloadWidgets()).toBe(first);
  });

  test("il fallback del lazy in WidgetRenderer annuncia lo stato «preparazione»", () => {
    // SSR: il `lazy` è sospeso e React rende il fallback del Suspense, anche se il modulo
    // è già in cache nella sessione di test.
    const markup = renderToStaticMarkup(
      <WidgetRenderer response={'root = TextContent("ciao")'} />,
    );
    expect(markup).toContain('role="status"');
    expect(markup).toContain(t("widget.preparing"));
  });
});
