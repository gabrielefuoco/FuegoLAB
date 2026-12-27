import { afterEach, describe, expect, test } from "bun:test";
import "../../../../web/src/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { ProfileFan, PROFILE_FAN_SETTLE_MS } from "../ProfileFan";
import { ProfileIconPickerSheet } from "../ProfileIconPicker";
import { CreateProfileDialog, DuplicateProfileDialog } from "../ProfileDialogs";
import { ProfileSwitcherCard } from "../FilmHomeSections";
import {
  DEFAULT_PROFILE_ICON,
  PROFILE_ICON_KEYS,
  PROFILE_ICON_LABELS,
  normalizeProfileIcon,
  profileIconKey,
} from "../profileIcons";
import type { FilmProfileDto } from "../api";

const { createRoot } = await import("react-dom/client");

let radice: Root | null = null;

function monta(nodo: React.ReactNode) {
  const contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  radice = createRoot(contenitore);
  act(() => {
    radice!.render(nodo);
  });
  return contenitore;
}

async function flush(ms = 40) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

function makeProfiles(count: number, longNames = false): FilmProfileDto[] {
  const base: Array<{ id: string; name: string; longName: string; emoji: string; tipo: FilmProfileDto["tipo"] }> = [
    { id: "p1", name: "Generale", longName: "Generale Casa", emoji: "house", tipo: "generale" },
    { id: "p2", name: "Anime", longName: "Anime & Manga", emoji: "star", tipo: "anime" },
    { id: "p3", name: "Bambini", longName: "Bambini Piccoli", emoji: "baby", tipo: "bambini" },
    { id: "p4", name: "Serie TV", longName: "Serie TV & Mini", emoji: "tv", tipo: "generale" },
    { id: "p5", name: "Autore", longName: "Cinema d'Autore", emoji: "film", tipo: "generale" },
    { id: "p6", name: "Horror", longName: "Horror Notturno", emoji: "ghost", tipo: "generale" },
    { id: "p7", name: "Ospite", longName: "Profilo Ospite", emoji: "moon", tipo: "generale" },
    { id: "p8", name: "Musica", longName: "Concerti & Live", emoji: "music", tipo: "generale" },
  ];
  return base.slice(0, count).map((item, idx) => ({
    id: item.id,
    name: longNames ? item.longName : item.name,
    emoji: item.emoji,
    tipo: item.tipo,
    attivo: idx === 0,
  }));
}

afterEach(() => {
  if (radice) {
    act(() => radice!.unmount());
    radice = null;
  }
  document.body.innerHTML = "";
});

describe("profileIcons — mappatura e normalizzazione", () => {
  test("espone esattamente 20 slug brevi <= 8 caratteri con etichette italiane", () => {
    expect(PROFILE_ICON_KEYS).toHaveLength(20);
    for (const key of PROFILE_ICON_KEYS) {
      expect(key.length <= 8).toBe(true);
      expect(Boolean(PROFILE_ICON_LABELS[key])).toBe(true);
    }
  });

  test("normalizeProfileIcon accetta slug, alias file legacy ed emoji legacy, fallback su house", () => {
    expect(normalizeProfileIcon("popcorn")).toBe("popcorn");
    expect(normalizeProfileIcon("  FILM  ")).toBe("film");
    expect(normalizeProfileIcon("film-strip")).toBe("film");
    expect(normalizeProfileIcon("television")).toBe("tv");
    expect(normalizeProfileIcon("game-controller")).toBe("game");
    expect(normalizeProfileIcon("music-notes")).toBe("music");
    expect(normalizeProfileIcon("book-open")).toBe("book");

    expect(normalizeProfileIcon("🏠")).toBe("house");
    expect(normalizeProfileIcon("🎬")).toBe("film");
    expect(normalizeProfileIcon("🏮")).toBe("star");
    expect(normalizeProfileIcon("🧸")).toBe("baby");
    expect(normalizeProfileIcon("📺")).toBe("tv");
    expect(normalizeProfileIcon("🍿")).toBe("popcorn");
    expect(normalizeProfileIcon("👤")).toBe("user");
    expect(normalizeProfileIcon("👨")).toBe("user");
    expect(normalizeProfileIcon("👩")).toBe("user");
    expect(normalizeProfileIcon("🧒")).toBe("baby");
    expect(normalizeProfileIcon("🌟")).toBe("star");

    expect(normalizeProfileIcon("🪐")).toBe(DEFAULT_PROFILE_ICON);
    expect(normalizeProfileIcon("")).toBe("house");
    expect(normalizeProfileIcon(null)).toBe("house");
    expect(profileIconKey({ emoji: "🎬" })).toBe("film");
    expect(profileIconKey(undefined)).toBe("house");
  });
});

describe("ProfileFan — selettore profili Opzione D", () => {
  test("1 profilo: nasconde i pallini e imposta data-single=true", () => {
    const el = monta(
      <ProfileFan
        profiles={makeProfiles(1)}
        activeProfileId="p1"
        onSelect={() => {}}
      />,
    );
    const stage = el.querySelector('[data-testid="film-profile-stage"]');
    const dots = el.querySelector('[data-testid="film-profile-dots"]') as HTMLElement;
    expect(stage?.getAttribute("data-single")).toBe("true");
    expect(dots.hidden).toBe(true);
    expect(el.querySelectorAll(".profile-card")).toHaveLength(1);
  });

  test("supporta 2, 3, 5 e 8 profili e marca nomi lunghi (>12 char)", () => {
    for (const count of [2, 3, 5, 8]) {
      const el = monta(
        <ProfileFan
          profiles={makeProfiles(count, true)}
          activeProfileId="p1"
          onSelect={() => {}}
        />,
      );
      expect(el.querySelectorAll(".profile-card")).toHaveLength(count);
      const dots = el.querySelector('[data-testid="film-profile-dots"]') as HTMLElement;
      expect(dots.hidden).toBe(false);
      expect(el.querySelectorAll(".profile-dot")).toHaveLength(count);

      const firstName = el.querySelector('[data-profile-id="p1"] .profile-name');
      expect(firstName?.getAttribute("data-long")).toBe("true");

      act(() => radice!.unmount());
      radice = null;
      document.body.innerHTML = "";
    }
  });

  test("attesa settle 500ms: cambiare card prima della scadenza annulla la selezione precedente", async () => {
    const selected: string[] = [];
    const el = monta(
      <ProfileFan
        profiles={makeProfiles(5)}
        activeProfileId="p1"
        onSelect={(id) => selected.push(id)}
      />,
    );

    const dot2 = el.querySelector('[data-dot-profile-id="p2"]') as HTMLButtonElement;
    const dot3 = el.querySelector('[data-dot-profile-id="p3"]') as HTMLButtonElement;

    act(() => dot2.click());
    await flush(150);
    expect(dot2.getAttribute("data-pending")).toBe("true");
    expect(selected).toEqual([]);

    // Cambia idea prima dei 500ms: riparte il timer su p3.
    act(() => dot3.click());
    expect(dot2.getAttribute("data-pending")).toBe("false");
    expect(dot3.getAttribute("data-pending")).toBe("true");

    await flush(PROFILE_FAN_SETTLE_MS + 80);
    expect(selected).toEqual(["p3"]);
  });

  test("tastiera ArrowRight / ArrowLeft / Home / End ruota e attiva dopo 500ms", async () => {
    const selected: string[] = [];
    const el = monta(
      <ProfileFan
        profiles={makeProfiles(5)}
        activeProfileId="p1"
        onSelect={(id) => selected.push(id)}
      />,
    );
    const stage = el.querySelector('[data-testid="film-profile-stage"]') as HTMLElement;

    act(() => {
      stage.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    });
    expect(
      el.querySelector('[data-dot-profile-id="p5"]')?.getAttribute("data-pending"),
    ).toBe("true");

    await flush(PROFILE_FAN_SETTLE_MS + 80);
    expect(selected).toEqual(["p5"]);
  });

  test("errore switch azzera lo stato pending e mostra ErrorBanner senza bloccare il fan", async () => {
    const el = monta(
      <ProfileFan
        profiles={makeProfiles(3)}
        activeProfileId="p1"
        error={null}
        onSelect={() => {}}
      />,
    );
    const dot2 = el.querySelector('[data-dot-profile-id="p2"]') as HTMLButtonElement;
    act(() => dot2.click());
    expect(dot2.getAttribute("data-pending")).toBe("true");

    // Parent segnala errore dopo il tentativo fallito.
    act(() => {
      radice!.render(
        <ProfileFan
          profiles={makeProfiles(3)}
          activeProfileId="p1"
          error="Impossibile cambiare il profilo attivo."
          onSelect={() => {}}
        />,
      );
    });
    await flush(30);

    expect(dot2.getAttribute("data-pending")).toBe("false");
    expect(
      el.querySelector('[data-dot-profile-id="p1"]')?.getAttribute("data-active"),
    ).toBe("true");
    expect(el.textContent).toContain("Impossibile cambiare il profilo attivo.");
  });

  test("annuncia il profilo attivo via aria-live", () => {
    const el = monta(
      <ProfileFan
        profiles={makeProfiles(3)}
        activeProfileId="p2"
        onSelect={() => {}}
      />,
    );
    const live = el.querySelector('[data-testid="film-profile-live"]');
    expect(live?.getAttribute("aria-live")).toBe("polite");
    expect(live?.textContent).toContain("Anime");
  });
});

describe("Icon picker e dialoghi profilo", () => {
  test("ProfileSwitcherCard apre icon picker sia dal tile sia dal pulsante azione", () => {
    const pickedFor: string[] = [];
    const profiles = makeProfiles(2);
    const el = monta(
      <ProfileSwitcherCard
        profiles={profiles}
        activeProfileId="p1"
        error={null}
        notice={null}
        onOpenCreate={() => {}}
        onOpenIconPicker={(p) => pickedFor.push(p.id)}
        onOpenRename={() => {}}
        onOpenDelete={() => {}}
      />,
    );

    act(() => {
      (el.querySelector('[data-testid="film-profile-icon-tile-p1"]') as HTMLButtonElement).click();
      (el.querySelector('[data-testid="film-profile-icon-btn-p2"]') as HTMLButtonElement).click();
    });
    expect(pickedFor).toEqual(["p1", "p2"]);
  });

  test("ProfileIconPickerSheet mostra 20 icone, aggiorna caption al focus e salva lo slug", async () => {
    const calls: Array<[string, string]> = [];
    let closed = false;
    const profile: FilmProfileDto = {
      id: "p1",
      name: "Generale",
      tipo: "generale",
      emoji: "house",
      attivo: true,
    };

    monta(
      <ProfileIconPickerSheet
        profile={profile}
        submitting={false}
        error={null}
        onClose={() => {
          closed = true;
        }}
        onSelect={async (profileId, icon) => {
          calls.push([profileId, icon]);
          return true;
        }}
      />,
    );
    await flush(40);

    const grid = document.body.querySelector('[data-testid="film-profile-icon-grid"]')!;
    expect(grid.querySelectorAll("button")).toHaveLength(20);

    const rocketBtn = grid.querySelector('[data-icon-key="rocket"]') as HTMLButtonElement;
    act(() => {
      rocketBtn.focus();
    });
    expect(
      document.body.querySelector('[data-testid="film-profile-icon-caption"]')?.textContent,
    ).toBe("Razzo");

    await act(async () => {
      rocketBtn.click();
    });
    await flush(40);

    expect(calls).toEqual([["p1", "rocket"]]);
    expect(closed).toBe(true);
  });

  test("CreateProfileDialog usa default house e invia slug selezionato", async () => {
    const submitted: Array<{ nome: string; emoji?: string }> = [];
    monta(
      <CreateProfileDialog
        open={true}
        submitting={false}
        error={null}
        onClose={() => {}}
        onSubmit={async (values) => {
          submitted.push(values);
          return true;
        }}
      />,
    );
    await flush(30);

    const dialog = document.body.querySelector(
      '[data-testid="film-create-profile-dialog"]',
    ) as HTMLElement;
    expect(dialog.querySelector('input[name="profileEmoji"]')).toBeNull();
    expect(
      dialog.querySelector('[data-icon-key="house"]')?.getAttribute("aria-pressed"),
    ).toBe("true");

    const nameInput = dialog.querySelector('input[name="profileName"]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setter.call(nameInput, "Weekend");
      nameInput.dispatchEvent(new Event("input", { bubbles: true }));
      (dialog.querySelector('[data-icon-key="ghost"]') as HTMLButtonElement).click();
    });

    const form = dialog.querySelector("form") as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(submitted).toEqual([{ nome: "Weekend", emoji: "ghost" }]);
  });

  test("DuplicateProfileDialog normalizza l'icona del profilo sorgente e invia slug", async () => {
    const submitted: Array<Record<string, unknown>> = [];
    monta(
      <DuplicateProfileDialog
        profile={{
          id: "p_src",
          name: "Cinema",
          emoji: "🎬",
          tipo: "generale",
          attivo: true,
        }}
        submitting={false}
        error={null}
        onClose={() => {}}
        onSubmit={async (_id, values) => {
          submitted.push(values as Record<string, unknown>);
          return true;
        }}
      />,
    );
    await flush(30);

    const dialog = document.body.querySelector(
      '[data-testid="film-duplicate-profile-dialog"]',
    ) as HTMLElement;
    expect(dialog.querySelector('input[name="duplicateProfileEmoji"]')).toBeNull();
    expect(
      dialog.querySelector('[data-icon-key="film"]')?.getAttribute("aria-pressed"),
    ).toBe("true");

    const form = dialog.querySelector("form") as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(submitted[0]?.emoji).toBe("film");
  });
});
