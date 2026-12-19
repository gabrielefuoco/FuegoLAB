import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PendingAction } from "@fuegolab/shared/hitl";
import { HitlCard } from "@/core/hitl/HitlCard";
import { mediaHitlRenderers } from "../hitl/mediaHitlRenderers";
import {
  MEDIA_ACCOUNT_LIBRARY_ACTION_TYPE,
  MEDIA_ACCOUNT_PLAYLIST_ACTION_TYPE,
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

describe("card HITL Media: media.account_playlist", () => {
  test("create: HitlCard mostra Scarta/Conferma, titolo, privacy, nota e niente 'Azione non supportata'", () => {
    const payload = {
      operation: "create",
      name: "QA2 Test",
      privacy: "PRIVATE",
      description: "Playlist serale",
      tracks: [
        {
          videoId: "vid-acc-1",
          title: "Eleganza all'Alba",
          artists: ["Strumentale Jazz"],
        },
      ],
      note: "Richiesta dalla chat",
    };
    const pending = action({
      actionType: MEDIA_ACCOUNT_PLAYLIST_ACTION_TYPE,
      payload,
    });
    const renderer = mediaHitlRenderers[MEDIA_ACCOUNT_PLAYLIST_ACTION_TYPE]!;
    expect(renderer).toBeDefined();
    expect(renderer.getHeader(payload)).toEqual({
      label: "Nuova playlist",
      tone: "accent",
    });

    const cardHtml = renderToStaticMarkup(
      createElement(HitlCard, {
        action: pending,
        renderer,
        draft: payload,
        onDraftChange: () => {},
        busy: false,
        onConfirm: () => {},
        onReject: () => {},
      }),
    );
    expect(cardHtml).not.toContain("Azione non supportata");
    expect(cardHtml).toContain("Scarta");
    expect(cardHtml).toContain("Conferma");
    expect(cardHtml).toContain("Creare la playlist «QA2 Test»");
    expect(cardHtml).toContain("Privata");
    expect(cardHtml).toContain("Playlist serale");
    expect(cardHtml).toContain("Eleganza all&#x27;Alba");
    expect(cardHtml).toContain("Richiesta dalla chat");
    expect(cardHtml).not.toContain("vid-acc-1");
  });

  test("update, add_items, remove_items, delete: intestazioni e testi coerenti", () => {
    const renderer = mediaHitlRenderers[MEDIA_ACCOUNT_PLAYLIST_ACTION_TYPE]!;

    expect(
      renderer.getHeader({ operation: "update", playlistId: "PL1", name: "Jazz" }),
    ).toEqual({ label: "Aggiorna playlist", tone: "neutral" });
    const updateHtml = body(MEDIA_ACCOUNT_PLAYLIST_ACTION_TYPE, {
      operation: "update",
      playlistId: "PL1",
      name: "Jazz QA",
      rename: false,
      privacy: "UNLISTED",
    });
    expect(updateHtml).toContain("Aggiornare la playlist «Jazz QA»");
    expect(updateHtml).toContain("Non elencata");
    expect(updateHtml).not.toContain("Nuovo nome:");

    const addOneHtml = body(MEDIA_ACCOUNT_PLAYLIST_ACTION_TYPE, {
      operation: "add_items",
      playlistId: "PL1",
      name: "Jazz QA",
      tracks: [{ videoId: "v1", title: "Brano Uno" }],
    });
    expect(addOneHtml).toContain("Aggiungere 1 brano a «Jazz QA»");
    expect(addOneHtml).toContain("Brano Uno");

    const removeManyHtml = body(MEDIA_ACCOUNT_PLAYLIST_ACTION_TYPE, {
      operation: "remove_items",
      playlistId: "PL1",
      name: "Jazz QA",
      tracks: [
        { videoId: "v1", title: "Uno" },
        { videoId: "v2", title: "Due" },
      ],
    });
    expect(renderer.getHeader({ operation: "remove_items" })).toEqual({
      label: "Togli dalla playlist",
      tone: "danger",
    });
    expect(removeManyHtml).toContain("Togliere 2 brani da «Jazz QA»");

    expect(renderer.getHeader({ operation: "delete" })).toEqual({
      label: "Elimina playlist",
      tone: "danger",
    });
    const deleteHtml = body(MEDIA_ACCOUNT_PLAYLIST_ACTION_TYPE, {
      operation: "delete",
      playlistId: "PL1",
      name: "Vecchia",
    });
    expect(deleteHtml).toContain("Eliminare la playlist «Vecchia»");
  });

  test("ricevute confirm/reject e resilienza con payload minimale", () => {
    const createPayload = { operation: "create", name: "QA2 Test" };
    const confirmedCreate = receipt(
      MEDIA_ACCOUNT_PLAYLIST_ACTION_TYPE,
      createPayload,
      {
        acknowledged: true,
        operation: "create",
        playlistId: "PLG2x",
        name: "QA2 Test",
        remoteApplied: true,
        tracks: { count: 0, titles: [] },
        message: "Playlist YouTube Music «QA2 Test» creata (PLG2x) con 0 brani.",
      },
      "confirmed",
    );
    expect(confirmedCreate).toContain("QA2 Test");
    expect(confirmedCreate).toContain("Creata");
    expect(confirmedCreate).toContain("0 brani");
    expect(confirmedCreate).toContain("su YouTube Music");

    const confirmedAdd = receipt(
      MEDIA_ACCOUNT_PLAYLIST_ACTION_TYPE,
      { operation: "add_items", name: "QA2 Test" },
      {
        acknowledged: true,
        operation: "add_items",
        playlistId: "PLG2x",
        name: "QA2 Test",
        remoteApplied: true,
        tracks: { count: 1, titles: ["Eleganza all'Alba"] },
      },
      "confirmed",
    );
    expect(confirmedAdd).toContain("Aggiunti 1 brano");

    const rejected = receipt(
      MEDIA_ACCOUNT_PLAYLIST_ACTION_TYPE,
      createPayload,
      null,
      "rejected",
    );
    expect(rejected).toContain("Nuova playlist: QA2 Test");
    expect(rejected).toContain("Scartato");

    const minimalHtml = body(MEDIA_ACCOUNT_PLAYLIST_ACTION_TYPE, {});
    expect(minimalHtml).toContain("Playlist YouTube Music");
  });
});

describe("card HITL Media: media.account_library", () => {
  test("add/remove brani e subscribe/unsubscribe artisti con ricevute", () => {
    const renderer = mediaHitlRenderers[MEDIA_ACCOUNT_LIBRARY_ACTION_TYPE]!;
    expect(renderer).toBeDefined();

    const addPayload = {
      operation: "add",
      tracks: [
        { videoId: "v-lib-1", title: "Mi arrendo", artists: ["Artista"] },
      ],
      note: "Salva nei miei brani",
    };
    expect(renderer.getHeader(addPayload)).toEqual({
      label: "Salva in libreria",
      tone: "accent",
    });
    const addHtml = body(MEDIA_ACCOUNT_LIBRARY_ACTION_TYPE, addPayload);
    expect(addHtml).toContain("Salvare 1 brano in libreria");
    expect(addHtml).toContain("Mi arrendo");
    expect(addHtml).toContain("Salva nei miei brani");
    expect(addHtml).not.toContain("v-lib-1");

    const subPayload = {
      operation: "subscribe",
      artists: [
        { channelId: "UC-secret-1", name: "Valerio Rosso" },
        { channelId: "UC-secret-2", name: "Nirvana" },
      ],
    };
    expect(renderer.getHeader(subPayload)).toEqual({
      label: "Iscriviti a canali",
      tone: "accent",
    });
    const subHtml = body(MEDIA_ACCOUNT_LIBRARY_ACTION_TYPE, subPayload);
    expect(subHtml).toContain("Iscriversi a 2 artisti");
    expect(subHtml).toContain("Valerio Rosso");
    expect(subHtml).toContain("Nirvana");
    expect(subHtml).not.toContain("UC-secret-1");

    expect(renderer.getHeader({ operation: "remove" })).toEqual({
      label: "Togli dalla libreria",
      tone: "danger",
    });
    expect(renderer.getHeader({ operation: "unsubscribe" })).toEqual({
      label: "Disiscriviti da canali",
      tone: "danger",
    });

    const addReceipt = receipt(
      MEDIA_ACCOUNT_LIBRARY_ACTION_TYPE,
      addPayload,
      {
        acknowledged: true,
        operation: "add",
        remoteApplied: true,
        tracks: { count: 1, titles: ["Mi arrendo"] },
        artists: { count: 0, names: [] },
      },
      "confirmed",
    );
    expect(addReceipt).toContain("Salva in libreria");
    expect(addReceipt).toContain("1 brano");
    expect(addReceipt).toContain("salvati in libreria");

    const subReceipt = receipt(
      MEDIA_ACCOUNT_LIBRARY_ACTION_TYPE,
      subPayload,
      {
        acknowledged: true,
        operation: "subscribe",
        remoteApplied: true,
        tracks: { count: 0, titles: [] },
        artists: { count: 2, names: ["Valerio Rosso", "Nirvana"] },
      },
      "confirmed",
    );
    expect(subReceipt).toContain("Iscriviti a canali");
    expect(subReceipt).toContain("2 artisti");

    const rejectedSub = receipt(
      MEDIA_ACCOUNT_LIBRARY_ACTION_TYPE,
      subPayload,
      null,
      "rejected",
    );
    expect(rejectedSub).toContain("Iscriviti a canali");
    expect(rejectedSub).toContain("Scartato");

    const emptyHtml = body(MEDIA_ACCOUNT_LIBRARY_ACTION_TYPE, {});
    expect(emptyHtml).toContain("Proposta Media");
  });
});
