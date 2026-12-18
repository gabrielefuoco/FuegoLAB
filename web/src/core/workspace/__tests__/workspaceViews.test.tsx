import { afterEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { ToastProvider } from "@/core/ui";
import { WorkspaceFilesView } from "../WorkspaceFilesView";
import { WorkspaceSkillsView } from "../WorkspaceSkillsView";

const { createRoot } = await import("react-dom/client");

let radice: Root | null = null;
const originalFetch = globalThis.fetch;

function risposta(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function monta(nodo: React.ReactNode) {
  const contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  radice = createRoot(contenitore);
  act(() =>
    radice!.render(
      <MemoryRouter>
        <ToastProvider>{nodo}</ToastProvider>
      </MemoryRouter>,
    ),
  );
  return contenitore;
}

async function attendi(finche: () => boolean, ms = 300) {
  const scadenza = Date.now() + ms;
  while (Date.now() < scadenza && !finche()) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
  }
  // Un giro in più dentro act: le query di usage/skill finiscono dopo il primo render.
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
}

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
  globalThis.fetch = originalFetch;
});

const TARGET = { appId: "briefing", agentId: "curator", instanceId: "inst-1" };

function mockFetch() {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.startsWith("/api/workspace/usage")) {
      return risposta({ bytes: 2048, files: 3, partial: false });
    }
    if (url.startsWith("/api/workspace")) {
      return risposta({
        path: "",
        entries: [
          { name: "briefings", path: "briefings", type: "dir" },
          { name: "note.md", path: "note.md", type: "file", size: 120 },
        ],
      });
    }
    if (url.startsWith("/api/skills")) {
      return risposta({
        skills: [
          {
            name: "artefatti",
            dirName: "artefatti",
            description: "Come scrivere un documento che resta",
            content: "# Istruzioni",
            path: "skills/artefatti/SKILL.md",
            updatedAt: "2026-12-18T10:00:00.000Z",
            modelInvocation: true,
          },
        ],
        warnings: [],
      });
    }
    return risposta({});
  }) as typeof fetch;
}

describe("File e skill", () => {
  test("i bottoni Elimina dicono l'oggetto: «Elimina briefings», «Elimina artefatti»", async () => {
    mockFetch();
    const host = monta(
      <>
        <WorkspaceFilesView {...TARGET} active />
        <WorkspaceSkillsView {...TARGET} active />
      </>,
    );
    await attendi(() => host.querySelectorAll('button[aria-label^="Elimina "]').length >= 3);

    const etichette = [...host.querySelectorAll('button[aria-label^="Elimina "]')].map((b) =>
      b.getAttribute("aria-label"),
    );
    expect(etichette).toContain("Elimina briefings");
    expect(etichette).toContain("Elimina note.md");
    expect(etichette).toContain("Elimina artefatti");
    // Niente «Elimina» o «Elimina skill» ripetuti senza soggetto.
    expect(etichette).not.toContain("Elimina");
    expect(etichette).not.toContain("Elimina skill");
  });

  test("«Aggiorna elenco» sta nella stessa riga di comandi di «Carica» / «Nuova», con bersaglio comodo", async () => {
    mockFetch();
    const host = monta(
      <>
        <WorkspaceFilesView {...TARGET} active />
        <WorkspaceSkillsView {...TARGET} active />
      </>,
    );
    await attendi(() => host.querySelectorAll('button[aria-label="Aggiorna elenco"]').length === 2);

    const aggiorna = [...host.querySelectorAll<HTMLButtonElement>('button[aria-label="Aggiorna elenco"]')];
    expect(aggiorna).toHaveLength(2);
    const carica = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Carica"))!;
    const nuova = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Nuova"))!;

    // File: aggiorna e Carica nello stesso gruppo (la riga di comandi, non l'icona sciolta).
    const gruppoFile = aggiorna[0]!.parentElement!;
    expect(gruppoFile.contains(carica)).toBe(true);
    expect(gruppoFile.className).toContain("ml-auto");
    // Skill: aggiorna e Nuova nello stesso gruppo.
    const gruppoSkill = aggiorna[1]!.parentElement!;
    expect(gruppoSkill.contains(nuova)).toBe(true);
    expect(gruppoSkill.className).toContain("ml-auto");

    // Bottone con testo: cresce a 44px col dito (`tap-target`).
    for (const bottone of aggiorna) {
      expect(bottone.className).toContain("tap-target");
    }
  });
});
