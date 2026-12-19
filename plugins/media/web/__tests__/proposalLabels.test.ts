import { describe, expect, test } from "bun:test";
import { formatDay, formatDuration } from "../api";
import {
  accountLibraryOperationHeader,
  accountPlaylistOperationHeader,
  artistsOf,
  collectionOperationHeader,
  likeOperationHeader,
  limitTitles,
  musicProposalHeader,
  musicProposalSummary,
  privacyLabel,
  proposalHeader,
  proposalSummary,
  tracksOf,
} from "../proposalLabels";

describe("proposalLabels: le parole delle proposte Media", () => {
  test("intestazioni per operazione, con il tono giusto", () => {
    expect(collectionOperationHeader("create")).toEqual({
      label: "Nuova raccolta",
      tone: "accent",
    });
    expect(collectionOperationHeader("delete")).toEqual({
      label: "Cancella raccolta",
      tone: "danger",
    });
    expect(collectionOperationHeader("add_items")).toEqual({
      label: "Aggiungi brani",
      tone: "accent",
    });
    expect(collectionOperationHeader("remove_items")).toEqual({
      label: "Togli brani",
      tone: "danger",
    });
    expect(likeOperationHeader("like")).toEqual({
      label: "Like",
      tone: "accent",
    });
    expect(likeOperationHeader("unlike")).toEqual({
      label: "Togli like",
      tone: "danger",
    });
    expect(
      proposalHeader("media.like", { operation: "unlike", tracks: [] }),
    ).toEqual({ label: "Togli like", tone: "danger" });
    expect(
      proposalHeader("media.collection", { operation: "update" }),
    ).toEqual({ label: "Modifica raccolta", tone: "neutral" });
    expect(accountPlaylistOperationHeader("create")).toEqual({
      label: "Nuova playlist",
      tone: "accent",
    });
    expect(accountPlaylistOperationHeader("delete")).toEqual({
      label: "Elimina playlist",
      tone: "danger",
    });
    expect(
      proposalHeader("media.account_playlist", { operation: "add_items" }),
    ).toEqual({ label: "Aggiungi alla playlist", tone: "accent" });
    expect(accountLibraryOperationHeader("subscribe")).toEqual({
      label: "Iscriviti a canali",
      tone: "accent",
    });
    expect(
      proposalHeader("media.account_library", { operation: "remove" }),
    ).toEqual({ label: "Togli dalla libreria", tone: "danger" });
    expect(proposalHeader("altro.tipo", {})).toEqual({
      label: "Proposta Media",
      tone: "neutral",
    });
  });

  test("artistsOf e proposalSummary per proposte artisti account", () => {
    expect(
      artistsOf({
        artists: [
          { channelId: "UC1", name: "Valerio Rosso" },
          { channelId: "UC2" },
          { channelId: "" },
        ],
      }),
    ).toEqual([
      { key: "UC1", name: "Valerio Rosso" },
      { key: "UC2", name: "UC2" },
    ]);
    expect(
      proposalSummary({
        operation: "subscribe",
        artists: [
          { channelId: "UC1", name: "Valerio Rosso" },
          { channelId: "UC2", name: "Nirvana" },
        ],
      }),
    ).toBe("Valerio Rosso, Nirvana");
  });

  test("lo spunto del video si legge «Spunto dal video» e riassume video e artisti", () => {
    const payload = {
      origin: "video",
      videoId: "vidCiao001",
      videoTitle: "Ciao dal canale",
      artists: ["Lucio Battisti"],
      tracks: [{ artist: "Lucio Battisti", title: "La canzone del sole" }],
      note: "Nominato nella trascrizione del video",
    };
    expect(proposalHeader("media.music_proposal", payload)).toEqual({
      label: "Spunto dal video",
      tone: "accent",
    });
    expect(musicProposalHeader()).toEqual({
      label: "Spunto dal video",
      tone: "accent",
    });
    // Il titolo del video, poi gli artisti nominati.
    expect(musicProposalSummary(payload)).toBe("Ciao dal canale · Lucio Battisti");
    expect(musicProposalSummary({ videoTitle: "Solo il video" })).toBe(
      "Solo il video",
    );
    expect(musicProposalSummary({ artists: ["Lucio Battisti"] })).toBe(
      "Lucio Battisti",
    );
    expect(
      musicProposalSummary({
        tracks: [{ title: "Uno" }, { title: "Due" }],
      }),
    ).toBe("Uno, Due");
    // Nella coda la riga dello spunto porta il titolo del video, senza id nudi.
    expect(proposalSummary(payload)).toBe("Ciao dal canale · Lucio Battisti");
  });

  test("tracksOf legge titolo e artisti, scarta le righe senza titolo o videoId", () => {
    const tracks = tracksOf({
      tracks: [
        { videoId: "v1", title: "La canzone del sole", artists: ["Lucio Battisti"] },
        { videoId: "v2", title: "Senza artisti" },
        { videoId: "v3" },
        { title: "Senza id" },
        "spazzatura",
      ],
    });
    expect(tracks).toHaveLength(2);
    expect(tracks[0]).toEqual({
      videoId: "v1",
      title: "La canzone del sole",
      artists: ["Lucio Battisti"],
    });
    expect(tracks[1]!.artists === undefined).toBe(true);
    expect(tracksOf(null)).toEqual([]);
  });

  test("proposalSummary: il nome se c'è, altrimenti i primi titoli dei brani", () => {
    expect(proposalSummary({ operation: "create", name: "Serate" })).toBe(
      "Serate",
    );
    expect(
      proposalSummary({
        operation: "add_items",
        tracks: [
          { videoId: "a", title: "Uno" },
          { videoId: "b", title: "Due" },
        ],
      }),
    ).toBe("Uno, Due");
    expect(
      proposalSummary({
        operation: "add_items",
        tracks: [
          { videoId: "a", title: "Uno" },
          { videoId: "b", title: "Due" },
          { videoId: "c", title: "Tre" },
          { videoId: "d", title: "Quattro" },
        ],
      }),
    ).toBe("Uno, Due, Tre · +1 altri");
    expect(proposalSummary({ operation: "delete" })).toBe("");
  });

  test("limitTitles taglia e dice quanti ne restano", () => {
    const { visible, hiddenCount } = limitTitles([1, 2, 3, 4, 5], 3);
    expect(visible).toEqual([1, 2, 3]);
    expect(hiddenCount).toBe(2);
    expect(limitTitles([1, 2], 3)).toEqual({ visible: [1, 2], hiddenCount: 0 });
  });

  test("privacyLabel traduce solo le tre visibilità note", () => {
    expect(privacyLabel("PRIVATE")).toBe("Privata");
    expect(privacyLabel("PUBLIC")).toBe("Pubblica");
    expect(privacyLabel("UNLISTED")).toBe("Non elencata");
    expect(privacyLabel("ALTRO")).toBeNull();
    expect(privacyLabel(null)).toBeNull();
  });

  test("formatDuration in m:ss e h:mm:ss, null se non c'è", () => {
    expect(formatDuration(205_000)).toBe("3:25");
    expect(formatDuration(65_000)).toBe("1:05");
    expect(formatDuration(3_661_000)).toBe("1:01:01");
    expect(formatDuration(null)).toBeNull();
    expect(formatDuration(undefined)).toBeNull();
    expect(formatDuration(-5)).toBeNull();
  });

  test("formatDay formatta la data del video o della proposta", () => {
    expect(formatDay("2026-12-17T10:30:00.000Z")).toContain("2026");
    expect(formatDay(null)).toBeNull();
    expect(formatDay("non-una-data")).toBeNull();
  });
});
