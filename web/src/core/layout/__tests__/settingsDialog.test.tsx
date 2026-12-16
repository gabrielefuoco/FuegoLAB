import * as bunTest from "bun:test";
import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import "@/core/ui/__tests__/dom";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";

const reqDialog = createRequire(import.meta.resolve("@radix-ui/react-dialog"));
const uleDir = fs.realpathSync(
  path.dirname(reqDialog.resolve("@radix-ui/react-use-layout-effect/package.json")),
);
const mockModule = (
  bunTest as unknown as {
    mock?: { module: (id: string, factory: () => unknown) => void };
  }
).mock?.module;
mockModule?.(path.join(uleDir, "dist", "index.mjs"), () => ({ useLayoutEffect }));
mockModule?.(path.join(uleDir, "dist", "index.js"), () => ({ useLayoutEffect }));

const { SettingsDialog } = await import("../SettingsDialog");
const { createRoot } = await import("react-dom/client");

let radice: Root | null = null;

function monta(nodo: React.ReactNode) {
  const contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  radice = createRoot(contenitore);
  act(() => radice!.render(nodo));
  return contenitore;
}

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
});

describe("SettingsDialog", () => {
  test("distingue le righe navigabili (chevron) da quelle informative (senza chevron né opacity-60)", async () => {
    let openedFiles = 0;
    monta(
      <SettingsDialog
        open
        onClose={() => {}}
        agentName="Coach"
        archivedCount={2}
        onOpenFiles={() => {
          openedFiles += 1;
        }}
      />,
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.innerHTML).not.toContain("opacity-60");

    // La sola riga navigabile è un bottone con chevron e richiama onOpenFiles.
    const rowButtons = [...dialog.querySelectorAll("button")].filter((b) =>
      b.textContent?.includes("File, skill e artefatti"),
    );
    expect(rowButtons).toHaveLength(1);
    const navButton = rowButtons[0]!;
    expect(navButton.querySelector("svg.lucide-chevron-right")).not.toBeNull();

    // Le righe informative sono div senza chevron.
    const infoRows = [...dialog.querySelectorAll("div.border-b")];
    expect(infoRows).toHaveLength(3);
    for (const row of infoRows) {
      expect(row.querySelector("svg.lucide-chevron-right")).toBeNull();
    }

    act(() => {
      navButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(openedFiles).toBe(1);
  });
});
