import { afterEach, describe, expect, test } from "bun:test";
import "../../../../web/src/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { ProfileSwitcherCard } from "../FilmHomeSections";
import { DuplicateProfileDialog } from "../ProfileDialogs";
import { filmHitlRenderers } from "../hitl/filmHitlRenderers";
import type { PendingAction } from "@fuegolab/shared/hitl";
import type { FilmProfileDto, FilmStremioProfilesDto } from "../api";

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

afterEach(() => {
  if (radice) {
    act(() => radice!.unmount());
    radice = null;
  }
  document.body.innerHTML = "";
});

const PROFILES: FilmProfileDto[] = [
  { id: "p_gen", name: "Generale", tipo: "generale", attivo: true },
  { id: "p_kids", name: "Bambini", tipo: "bambini", attivo: false },
];

const SUPPORTERS_STREMIO: FilmStremioProfilesDto = {
  supportati: true,
  premium: true,
  profiloCorrente: "sub_main",
  profili: [
    { id: "sub_main", nome: "Master", avatar: null, pin: false, èMaster: true },
    { id: "sub_kids", nome: "Kids", avatar: null, pin: true, èMaster: false },
  ],
  collegamenti: [{ profileId: "p_kids", stremioProfiloId: "sub_kids" }],
};

const FREE_STREMIO: FilmStremioProfilesDto = {
  supportati: false,
  premium: false,
  profiloCorrente: "sub_main",
  profili: [
    { id: "sub_main", nome: "Master Profile", avatar: null, pin: false, èMaster: true },
  ],
  collegamenti: [],
};

describe("UI sotto-profili Stremio (ticket film-v6/04)", () => {
  test("ProfileSwitcherCard Supporters: mostra select collegamento e invoca onLinkStremio", () => {
    const calls: Array<[string, string | null]> = [];
    const el = monta(
      <ProfileSwitcherCard
        profiles={PROFILES}
        activeProfileId="p_gen"
        error={null}
        notice={null}
        stremioProfiles={SUPPORTERS_STREMIO}
        onOpenCreate={() => {}}
        onOpenRename={() => {}}
        onOpenDelete={() => {}}
        onLinkStremio={(profileId, subId) => calls.push([profileId, subId])}
      />,
    );

    const selectKids = el.querySelector(
      '[data-testid="film-stremio-link-p_kids"]',
    ) as HTMLSelectElement | null;
    expect(selectKids).not.toBeNull();
    expect(selectKids!.value).toBe("sub_kids");
    expect(
      el.querySelector('[data-testid="film-stremio-unsupported-note"]'),
    ).toBeNull();

    act(() => {
      selectKids!.value = "";
      selectKids!.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(calls).toEqual([["p_kids", null]]);
  });

  test("ProfileSwitcherCard account free: nasconde select e mostra nota fallback senza errori", () => {
    const el = monta(
      <ProfileSwitcherCard
        profiles={PROFILES}
        activeProfileId="p_gen"
        error={null}
        notice={null}
        stremioProfiles={FREE_STREMIO}
        onOpenCreate={() => {}}
        onOpenRename={() => {}}
        onOpenDelete={() => {}}
        onLinkStremio={() => {}}
      />,
    );

    expect(
      el.querySelector('[data-testid="film-stremio-link-p_gen"]'),
    ).toBeNull();
    const note = el.querySelector(
      '[data-testid="film-stremio-unsupported-note"]',
    );
    expect(note).not.toBeNull();
    expect(note!.textContent).toContain("Supporters");
    expect(note!.textContent).toContain("Windows");
  });

  test("DuplicateProfileDialog Supporters mostra destinazione e modalità clone addon", async () => {
    const submitted: Array<{ profileId: string; values: Record<string, unknown> }> = [];
    monta(
      <DuplicateProfileDialog
        profile={PROFILES[0]!}
        stremioProfiles={SUPPORTERS_STREMIO}
        submitting={false}
        error={null}
        onClose={() => {}}
        onSubmit={async (profileId, values) => {
          submitted.push({ profileId, values: values as Record<string, unknown> });
          return true;
        }}
      />,
    );

    const destSelect = document.body.querySelector(
      '[data-testid="film-duplicate-stremio-dest"]',
    ) as HTMLSelectElement | null;
    expect(destSelect).not.toBeNull();

    act(() => {
      destSelect!.value = "sub_kids";
      destSelect!.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const modeSelect = document.body.querySelector(
      '[data-testid="film-duplicate-stremio-mode"]',
    ) as HTMLSelectElement | null;
    expect(modeSelect).not.toBeNull();
    act(() => {
      modeSelect!.value = "overwrite";
      modeSelect!.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const form = document.body.querySelector(
      '[data-testid="film-duplicate-profile-dialog"] form',
    ) as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expect(submitted).toHaveLength(1);
    expect(submitted[0]?.profileId).toBe("p_gen");
    expect(submitted[0]?.values.stremioProfiloDestinazione).toBe("sub_kids");
    expect(submitted[0]?.values.stremioModalita).toBe("overwrite");
    expect(submitted[0]?.values.ereditaSemiDa).toBe("p_gen");
  });

  test("DuplicateProfileDialog account free non mostra i selettori Stremio", () => {
    monta(
      <DuplicateProfileDialog
        profile={PROFILES[0]!}
        stremioProfiles={FREE_STREMIO}
        submitting={false}
        error={null}
        onClose={() => {}}
        onSubmit={async () => true}
      />,
    );

    expect(
      document.body.querySelector('[data-testid="film-duplicate-stremio-dest"]'),
    ).toBeNull();
  });

  test("film.addon_profilo_stremio usa i18n, chip e sanitizza eventuali URL", () => {
    const renderer = filmHitlRenderers["film.addon_profilo_stremio"]!;
    const Body = renderer.CardBody;
    const Receipt = renderer.ReceiptRow;
    const payload = {
      title: "",
      stremioProfiloId: "sub_kids",
      profiloNome: "Bambini",
      azione: "modifica" as const,
      id: "toastflix.addon.it",
      host: "https://secret-token@toastflix.example.com/manifest.json",
      motivo: "Disattiva su https://secret.example.com/abc",
    };
    const bodyEl = monta(
      <Body
        action={{ id: "a1", actionType: "film.addon_profilo_stremio", status: "pending", payload } as PendingAction}
        draft={payload}
        onDraftChange={() => {}}
        disabled={false}
      />,
    );
    expect(
      bodyEl.querySelector('[data-testid="hitl-film-addon-profilo-stremio"]'),
    ).not.toBeNull();
    expect(bodyEl.textContent).toContain("toastflix.example.com");
    expect(bodyEl.textContent).not.toContain("manifest.json");
    expect(bodyEl.textContent).not.toContain("secret-token");
    expect(bodyEl.textContent).toContain("[url-nascosto]");
    expect(renderer.getHeader(payload).label).toBe("Addon sotto-profilo Stremio");

    document.body.innerHTML = "";
    const receiptEl = monta(
      <Receipt
        action={{ id: "a1", actionType: "film.addon_profilo_stremio", status: "rejected", payload } as PendingAction}
      />,
    );
    expect(
      receiptEl.querySelector('[data-testid="hitl-film-addon-profilo-stremio-receipt"]'),
    ).not.toBeNull();
    expect(receiptEl.textContent).toContain('Modifica addon annullata per "Bambini"');
  });
});
