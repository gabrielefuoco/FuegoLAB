import { afterEach, describe, expect, test } from "bun:test";
import "../../../../web/src/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { HitlReceiptRow } from "@/core/hitl/HitlReceiptRow";
import { t } from "@/core/i18n/strings.it";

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

describe("HitlReceiptRow", () => {
  test("stato pending mostra il titolo e lo stato in attesa senza barra", () => {
    const html = renderToStaticMarkup(
      <HitlReceiptRow status="pending" title="Panca piana" />,
    );
    expect(html).toContain("Panca piana");
    expect(html).toContain(t("hitl.statusPending"));
    expect(html).not.toContain("line-through");
    expect(html).not.toContain("<button");
  });

  test("stato confirmed mostra titolo, riepilogo, tono e azione opzionale", () => {
    let cliccato = 0;
    const host = monta(
      <HitlReceiptRow
        status="confirmed"
        title="Dune"
        summary="Letto · 9/10"
        action={{ label: "Modifica", onClick: () => (cliccato += 1) }}
      />,
    );
    expect(host.textContent).toContain("Dune");
    expect(host.textContent).toContain("Letto · 9/10");
    expect(host.querySelector(".text-accent")).not.toBeNull();

    const btn = host.querySelector("button")!;
    expect(btn.textContent).toBe("Modifica");
    act(() => {
      btn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(cliccato).toBe(1);

    const dangerHtml = renderToStaticMarkup(
      <HitlReceiptRow status="confirmed" tone="danger" title="Rimosso: Dune" />,
    );
    expect(dangerHtml).toContain("text-danger");
  });

  test("stato rejected mostra titolo barrato ed etichetta scartato, con override opzionali", () => {
    const html = renderToStaticMarkup(
      <HitlReceiptRow
        status="rejected"
        title="Profilo aggiornato"
        rejectedTitle="Profilo fitness"
      />,
    );
    expect(html).toContain("Profilo fitness");
    expect(html).not.toContain("Profilo aggiornato");
    expect(html).toContain("line-through");
    expect(html).toContain(t("hitl.rejected"));

    const senzaBarra = renderToStaticMarkup(
      <HitlReceiptRow
        status="rejected"
        title="Rimosso: Dune"
        rejectedTitle="Mantenuto: Dune"
        strikeRejected={false}
        rejectedLabel={null}
      />,
    );
    expect(senzaBarra).toContain("Mantenuto: Dune");
    expect(senzaBarra).not.toContain("line-through");
    expect(senzaBarra).not.toContain(t("hitl.rejected"));
  });

  test("rispetta i vincoli grafici: niente title nativo, rounded-full o leading-*", () => {
    const html = [
      renderToStaticMarkup(<HitlReceiptRow status="pending" title="x" />),
      renderToStaticMarkup(
        <HitlReceiptRow status="confirmed" title="x" summary="y" />,
      ),
      renderToStaticMarkup(<HitlReceiptRow status="rejected" title="x" />),
    ].join("");
    expect(html).not.toContain("title=");
    expect(html).not.toContain("rounded-full");
    expect(html).not.toContain("leading-");
  });
});
