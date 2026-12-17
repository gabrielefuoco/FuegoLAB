import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PendingAction } from "@fuegolab/shared/hitl";
import { mediaHitlRenderers } from "../hitl/mediaHitlRenderers";
import {
  MEDIA_COLLECTION_ACTION_TYPE,
  MEDIA_LIKE_ACTION_TYPE,
} from "../proposalLabels";

function action<T>(input: {
  actionType: string;
  payload: T;
  status?: PendingAction["status"];
  result?: unknown;
}): PendingAction<T> {
  return {
    id: "act-1",
    appId: "media",
    chatId: "chat-1",
    turnId: "turn-1",
    actionType: input.actionType,
    status: input.status ?? "pending",
    payload: input.payload,
    result: input.result ?? null,
    createdAt: "2026-12-17T10:00:00.000Z",
  };
}

function body(actionType: string, payload: unknown): string {
  const renderer = mediaHitlRenderers[actionType]!;
  return renderToStaticMarkup(
    createElement(renderer.CardBody, {
      action: action({ actionType, payload }),
      draft: payload,
      onDraftChange: () => {},
      disabled: false,
    }),
  );
}

function receipt(
  actionType: string,
  payload: unknown,
  result: unknown,
  status: PendingAction["status"] = "confirmed",
): string {
  const renderer = mediaHitlRenderers[actionType]!;
  return renderToStaticMarkup(
    createElement(renderer.ReceiptRow, {
      action: action({ actionType, payload, result, status }),
    }),
  );
}

describe("card HITL Media: media.collection", () => {
  const payload = {
    operation: "create",
    name: "Serate in giardino",
    description: "Per l'estate",
    privacy: "PRIVATE",
    remotePlaylistId: "PL-remote-1",
    tracks: [
      { videoId: "vid-segreto-1", title: "La canzone del sole", artists: ["Lucio Battisti"] },
      { videoId: "vid-segreto-2", title: "Un'altra canzone", artists: ["Artista Due"] },
    ],
    note: "Sentita in un video",
  };

  test("intestazione e corpo: titoli e artisti, mai gli id dei brani", () => {
    const renderer = mediaHitlRenderers[MEDIA_COLLECTION_ACTION_TYPE]!;
    expect(renderer.getHeader(payload)).toEqual({
      label: "Nuova raccolta",
      tone: "accent",
    });

    const html = body(MEDIA_COLLECTION_ACTION_TYPE, payload);
    expect(html).toContain("Serate in giardino");
    expect(html).toContain("Per l&#x27;estate");
    expect(html).toContain("La canzone del sole");
    expect(html).toContain("Lucio Battisti");
    expect(html).toContain("Un&#x27;altra canzone");
    expect(html).toContain("Privata");
    expect(html).toContain("PL-remote-1");
    expect(html).toContain("Sentita in un video");
    expect(html).not.toContain("vid-segreto-1");
    expect(html).not.toContain("vid-segreto-2");
  });

  test("corpo: elenca al massimo 8 brani e dice quanti ne restano", () => {
    const many = {
      operation: "add_items",
      tracks: Array.from({ length: 11 }, (_, index) => ({
        videoId: `vid-${index}`,
        title: `Brano ${index + 1}`,
      })),
    };
    const html = body(MEDIA_COLLECTION_ACTION_TYPE, many);
    expect(html).toContain("Brano 8");
    expect(html).not.toContain("Brano 9");
    expect(html).toContain("+3 altri");
  });

  test("operazioni distruttive: tono danger e parola chiara", () => {
    expect(
      mediaHitlRenderers[MEDIA_COLLECTION_ACTION_TYPE]!.getHeader({
        operation: "delete",
        name: "Vecchia",
      }),
    ).toEqual({ label: "Cancella raccolta", tone: "danger" });
    expect(
      mediaHitlRenderers[MEDIA_COLLECTION_ACTION_TYPE]!.getHeader({
        operation: "remove_items",
        collectionId: "c-1",
        tracks: [],
      }),
    ).toEqual({ label: "Togli brani", tone: "danger" });
  });

  test("ricevuta: nome, numero di brani e se ha scritto su YouTube Music", () => {
    const html = receipt(
      MEDIA_COLLECTION_ACTION_TYPE,
      payload,
      {
        acknowledged: true,
        operation: "create",
        collectionId: "c-1",
        name: "Serate in giardino",
        remotePlaylistId: "PL-remote-1",
        remoteApplied: true,
        tracks: { count: 2, titles: ["La canzone del sole", "Un'altra canzone"] },
        message: "Raccolta creata.",
      },
    );
    expect(html).toContain("Serate in giardino");
    expect(html).toContain("2 brani");
    expect(html).toContain("su YouTube Music");
  });

  test("ricevuta di una proposta scartata: dice cosa è stato scartato", () => {
    const html = receipt(MEDIA_COLLECTION_ACTION_TYPE, payload, null, "rejected");
    expect(html).toContain("Nuova raccolta: Serate in giardino");
  });
});

describe("card HITL Media: media.like", () => {
  const likePayload = {
    operation: "like",
    tracks: [
      { videoId: "vid-like-1", title: "Brano preferito", artists: ["Qualcuno"] },
    ],
    note: "Dal video di ieri",
  };

  test("intestazione e corpo: cosa cambia, con i titoli", () => {
    const renderer = mediaHitlRenderers[MEDIA_LIKE_ACTION_TYPE]!;
    expect(renderer.getHeader(likePayload)).toEqual({
      label: "Like",
      tone: "accent",
    });
    const html = body(MEDIA_LIKE_ACTION_TYPE, likePayload);
    expect(html).toContain("Mettere like su 1 brano");
    expect(html).toContain("Brano preferito");
    expect(html).toContain("Qualcuno");
    expect(html).toContain("Dal video di ieri");
    expect(html).not.toContain("vid-like-1");
  });

  test("unlike: tono danger e frase al negativo", () => {
    const unlike = {
      operation: "unlike",
      tracks: [
        { videoId: "v1", title: "Uno" },
        { videoId: "v2", title: "Due" },
      ],
    };
    expect(
      mediaHitlRenderers[MEDIA_LIKE_ACTION_TYPE]!.getHeader(unlike),
    ).toEqual({ label: "Togli like", tone: "danger" });
    const html = body(MEDIA_LIKE_ACTION_TYPE, unlike);
    expect(html).toContain("Togliere il like da 2 brani");
  });

  test("ricevuta: operazione e quanti brani sono stati toccati", () => {
    const html = receipt(MEDIA_LIKE_ACTION_TYPE, likePayload, {
      acknowledged: true,
      operation: "like",
      remoteApplied: true,
      count: 1,
      titles: ["Brano preferito"],
      message: "Like messo.",
    });
    expect(html).toContain("Like");
    expect(html).toContain("1 brano");
  });
});
