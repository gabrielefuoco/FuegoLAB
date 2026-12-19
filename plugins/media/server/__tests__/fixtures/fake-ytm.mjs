// Finto CLI `ytm` per i test del wrapper e degli agenti di Media (ticket 197, 198):
// nessuna rete, nessuna dipendenza. Legge gli argomenti come il vero CLI e risponde con i
// codici 0/1/2/3 e le stesse forme JSON di ytmusicapi.
import fs from "node:fs";

const args = process.argv.slice(2);
const cmd = args[0] ?? "";

const capturePath = process.env.FAKE_YTM_CAPTURE;
const lockPath = process.env.FAKE_YTM_LOCK;
const logPath = process.env.FAKE_YTM_LOG;
const conflictsPath = process.env.FAKE_YTM_CONFLICTS;
const sleepMs = Number(process.env.FAKE_YTM_SLEEP_MS || "0");
const doctorCode = process.env.FAKE_YTM_DOCTOR_CODE || "0";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

if (capturePath) {
  fs.appendFileSync(
    capturePath,
    `${JSON.stringify({
      args,
      dataDir: process.env.YTM_DATA_DIR || null,
    })}\n`,
  );
}

let lockFd = null;
if (lockPath && !cmd.startsWith("sleep")) {
  try {
    lockFd = fs.openSync(lockPath, "wx");
  } catch {
    if (conflictsPath) fs.appendFileSync(conflictsPath, `${JSON.stringify(args)}\n`);
    console.error("CONCURRENTE: un'altra chiamata ytm e gia in corso");
    process.exit(90);
  }
}

const release = () => {
  if (lockFd !== null) {
    try {
      fs.closeSync(lockFd);
    } catch {
      // ignore
    }
    try {
      fs.unlinkSync(lockPath);
    } catch {
      // ignore
    }
  }
};

if (logPath) {
  fs.appendFileSync(logPath, `start ${cmd} ${Date.now()}\n`);
}

const secretLeak =
  'cookie: __Secure-3PAPISID=SUPERSEGRETO123; authorization: SAPISIDHASH 1700000000_deadbeefcookie';
const fail = (code, text) => {
  console.error(text);
  if (logPath) fs.appendFileSync(logPath, `end ${cmd} ${Date.now()}\n`);
  release();
  process.exit(code);
};

const finish = (payload) => {
  if (logPath) fs.appendFileSync(logPath, `end ${cmd} ${Date.now()}\n`);
  release();
  // Come il vecchio bug di `like --json`: righe di progresso su stdout prima del JSON.
  if (process.env.FAKE_YTM_NOISE_BEFORE_JSON && (cmd === "like" || cmd === "unlike")) {
    console.log("[1/1] like ok: prova");
  }
  console.log(typeof payload === "string" ? payload : JSON.stringify(payload));
  process.exit(0);
};

/** Esito applicativo non disponibile (exit 4): JSON su stdout, motivo su stderr. */
const finishUnavailable = (payload, text) => {
  console.error(text);
  if (logPath) fs.appendFileSync(logPath, `end ${cmd} ${Date.now()}\n`);
  release();
  console.log(JSON.stringify(payload));
  process.exit(4);
};

/** Argomenti posizionali: fuori i flag e il separatore `--` (gli id possono iniziare con -). */
const positional = (from) => args.slice(from).filter((arg) => arg !== "--" && !arg.startsWith("--"));
const valueAfter = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] ?? "" : "";
};

if (cmd === "doctor") {
  if (doctorCode === "1") {
    fail(1, `sessione morta (${secretLeak})`);
  }
  const privatePath = process.env.YTM_DATA_DIR || "";
  finish({
    esito: "VIVA",
    yt_li: "1",
    auth: `${privatePath}/browser.json`,
    checks: [{ check: "get_account_info", ok: true, detail: "account ok" }],
  });
}

if (cmd === "search") {
  const query = args[1] ?? "";
  if (query.includes("dead")) fail(1, secretLeak);
  if (query.includes("usage")) fail(2, `argomento mancante (${secretLeak})`);
  if (query.includes("rate")) fail(3, `HTTP 429 rate limit (${secretLeak})`);
  if (query.includes("crash")) fail(7, `errore imprevisto (${secretLeak})`);
  const pause = sleepMs > 0 ? sleepMs : 120;
  await sleep(pause);
  if (query.includes("vuoto")) {
    finish({ query, filter: "songs", count: 0, results: [] });
  }
  if (valueAfter("--filter") === "playlists") {
    finish({
      query,
      filter: "playlists",
      count: 2,
      results: [
        {
          playlistId: "PLesistente",
          title: "Playlist esistente",
          description: "Una playlist già su YouTube Music",
          count: 2,
        },
        { playlistId: "PLaltra", title: "Altra playlist", count: 5 },
      ],
    });
  }
  const catalog = [
    {
      videoId: "vid00000001",
      title: "Brano di prova",
      artists: [{ name: "Artista di prova" }],
      album: { name: "Album di prova" },
      duration: "3:45",
      duration_seconds: 225,
      videoType: "MUSIC_VIDEO_TYPE_ATV",
      thumbnails: [{ url: "https://img.example/1.jpg" }],
      isExplicit: false,
    },
    {
      videoId: "vid00000002",
      title: "Secondo brano",
      artists: [{ name: "Altro artista" }],
      album: { name: "Altro album" },
      duration: "4:10",
      duration_seconds: 250,
      videoType: "MUSIC_VIDEO_TYPE_ATV",
      thumbnails: [{ url: "https://img.example/2.jpg" }],
      isExplicit: false,
    },
  ];
  // L'artista che lo scenario e2e di Media si passa dal `video` al `musica`: la trascrizione
  // finta nomina Lucio Battisti e «La canzone del sole» (vedi `fixtures/fake-ytdlp.ts`).
  if (/battisti/i.test(query)) {
    finish({
      query,
      filter: valueAfter("--filter") || "songs",
      count: 1,
      results: [
        {
          videoId: "vidBattisti1",
          title: "La canzone del sole",
          artists: [{ name: "Lucio Battisti" }],
          album: { name: "Umanamente uomo: il sogno" },
          duration: "4:35",
          duration_seconds: 275,
          videoType: "MUSIC_VIDEO_TYPE_ATV",
          isExplicit: false,
        },
      ],
    });
  }
  // "due" (e "jazz": lo scenario e2e cerca «jazz per lavorare») → due risultati, per
  // provare limiti e proposte con più brani.
  const results =
    query.includes("due") || /jazz/i.test(query) ? catalog : catalog.slice(0, 1);
  finish({
    query,
    filter: valueAfter("--filter") || "songs",
    count: results.length,
    results,
  });
}

if (cmd === "account") {
  const verb = args[1] ?? "";
  if (verb === "info") {
    finish({
      accountName: "Alice Prova",
      channelHandle: "@aliceprova",
      accountPhotoUrl: "https://img.example/avatar.jpg",
    });
  }
  fail(2, `sottocomando account sconosciuto: ${verb}`);
}

if (cmd === "library") {
  const verb = args[1] ?? "";
  if (verb === "liked") {
    const limit = Number(valueAfter("--limit") || "50");
    const tracks = [
      {
        videoId: "like0000001",
        title: "Brano piaciuto",
        artists: [{ name: "Artista like" }],
        album: { name: "Album like" },
        duration: "3:10",
        duration_seconds: 190,
        thumbnails: [{ url: "https://img.example/like.jpg" }],
      },
      {
        videoId: "like0000002",
        title: "Altro piaciuto",
        artists: [{ name: "Altro artista" }],
        duration: "2:40",
        duration_seconds: 160,
      },
    ].slice(0, limit);
    finish({ count: tracks.length, tracks });
  }
  if (verb === "albums") {
    finish({
      count: 1,
      albums: [
        {
          browseId: "MPREb_album1",
          playlistId: "OLAK5uy_album1",
          title: "Album in libreria",
          artists: [{ name: "Artista album" }],
          year: "2020",
          thumbnails: [{ url: "https://img.example/album.jpg" }],
        },
      ],
    });
  }
  if (verb === "artists") {
    finish({
      count: 1,
      artists: [
        {
          browseId: "UCartista1",
          artist: "Artista in libreria",
          subscribers: "1K",
          thumbnails: [{ url: "https://img.example/artist.jpg" }],
        },
      ],
    });
  }
  if (verb === "subscriptions") {
    finish({
      count: 1,
      subscriptions: [
        {
          browseId: "UCiscritto1",
          artist: "Artista seguito",
          subscribers: "2K",
          thumbnails: [{ url: "https://img.example/sub.jpg" }],
        },
      ],
    });
  }
  if (verb === "add" || verb === "remove") {
    const ids = positional(2);
    if (ids.some((id) => id.includes("dead"))) fail(1, secretLeak);
    if (ids.some((id) => id.includes("rate"))) fail(3, `HTTP 429 rate limit (${secretLeak})`);
    if (ids.some((id) => id.includes("notoken") || id.includes("video"))) {
      const falliti = ids.map((videoId) => ({
        videoId,
        errore:
          "questo brano e un video musicale, non un brano audio: YouTube Music permette di salvarlo in libreria solo come brano audio",
      }));
      finishUnavailable(
        verb === "add"
          ? { added: [], saltati: [], falliti }
          : { removed: [], saltati: [], falliti },
        `library ${verb}: azione non disponibile per ${ids.join(", ")}`,
      );
    }
    if (verb === "add") {
      finish({ added: ids, saltati: [], falliti: [] });
    }
    finish({ removed: ids, saltati: [], falliti: [] });
  }
  if (verb === "subscribe") {
    const ids = positional(2);
    if (ids.some((id) => id.includes("dead"))) fail(1, secretLeak);
    finish({ iscritti: ids, falliti: [] });
  }
  if (verb === "unsubscribe") {
    const ids = positional(2);
    if (ids.some((id) => id.includes("dead"))) fail(1, secretLeak);
    finish({ disiscritti: ids, falliti: [] });
  }

  const songs = [
    {
      videoId: "lib00000001",
      title: "In libreria",
      artists: [{ name: "Artista libreria" }],
      album: { name: "Album libreria" },
      duration: "3:00",
      duration_seconds: 180,
      videoType: "MUSIC_VIDEO_TYPE_ATV",
    },
    {
      videoId: "lib00000002",
      title: "Altra in libreria",
      artists: [{ name: "Artista libreria" }],
      duration: "3:20",
      duration_seconds: 200,
    },
  ];
  finish({ count: songs.length, songs });
}

if (cmd === "history") {
  const history = [
    {
      videoId: "hist00000001",
      title: "Ascoltato di recente",
      artists: [{ name: "Artista storico" }],
      duration: "3:30",
      duration_seconds: 210,
      videoType: "MUSIC_VIDEO_TYPE_ATV",
    },
    {
      // Un risultato senza artisti (capita): il parsing non deve rompersi.
      videoId: "hist00000002",
      title: "Senza artisti",
      videoType: null,
    },
  ];
  finish({ count: history.length, history });
}

if (cmd === "like" || cmd === "unlike") {
  const ids = positional(1);
  if (ids.some((id) => id.includes("rate"))) fail(3, `HTTP 429 rate limit (${secretLeak})`);
  if (ids.some((id) => id.includes("dead"))) fail(1, secretLeak);
  // `_summary` del CLI: like/unlike rispondono con i tre elenchi.
  finish(
    cmd === "like"
      ? { piaciuti: ids, gia_piaciuti: [], falliti: [] }
      : { piaciuti: [], gia_piaciuti: ids, falliti: [] },
  );
}

if (cmd === "playlist") {
  const verb = args[1] ?? "";
  const argOf = (index) => args[index] ?? "";

  if (verb === "list") {
    finish({
      count: 2,
      playlists: [
        {
          // «Liked Music»: come il feed vero, il conteggio non c'è (e editable resta false).
          playlistId: "LM",
          title: "Liked Music",
          description: "Auto playlist",
          owned: false,
          thumbnails: [{ url: "https://img.example/liked.jpg" }],
        },
        {
          playlistId: "PLesistente",
          title: "Playlist esistente",
          description: "Una playlist già su YouTube Music",
          count: 2,
          owned: true,
          thumbnails: [{ url: "https://img.example/playlist.jpg" }],
        },
      ],
    });
  }

  if (verb === "show") {
    const playlistId = argOf(2);
    if (playlistId === "PLmancante") fail(2, "playlist non trovata");
    if (playlistId === "PLaccountErrore") fail(1, secretLeak);
    if (playlistId === "LM") {
      // Il conteggio vero dei piaciuti sta solo qui (`get_playlist('LM')` → trackCount).
      finish({
        id: "LM",
        title: "Liked Music",
        description: "Auto playlist",
        privacy: "PRIVATE",
        trackCount: 316,
        tracks: [
          {
            videoId: "like0000001",
            title: "Brano piaciuto",
            artists: [{ name: "Artista like" }],
            setVideoId: "sv-l1",
          },
        ],
      });
    }
    if (playlistId === "PLesistente") {
      finish({
        id: "PLesistente",
        title: "Playlist esistente",
        description: "Una playlist già su YouTube Music",
        privacy: "PRIVATE",
        trackCount: 2,
        tracks: [
          {
            videoId: "esist0000001",
            title: "Prima traccia esistente",
            artists: [{ name: "Artista E" }],
            setVideoId: "sv-1",
          },
          {
            videoId: "esist0000002",
            title: "Seconda traccia esistente",
            artists: [{ name: "Artista E" }],
            setVideoId: "sv-2",
          },
        ],
      });
    }
    finish({
      id: playlistId,
      title: "Playlist di prova",
      description: null,
      privacy: "PRIVATE",
      trackCount: 0,
      tracks: [],
    });
  }

  if (verb === "create") {
    const title = argOf(2);
    if (title.includes("rate")) fail(3, `HTTP 429 rate limit (${secretLeak})`);
    if (title.includes("dead")) fail(1, secretLeak);
    if (title.includes("usage")) fail(2, "errore d'uso");
    finish({
      playlistId: "PLcreata01",
      title,
      privacy: args.includes("--public") ? "PUBLIC" : "PRIVATE",
    });
  }

  if (verb === "add") {
    const playlistId = argOf(2);
    const ids = positional(3);
    if (playlistId === "PLbloccata") fail(2, "add_playlist_items: HTTP 400 (blocco temporaneo)");
    finish({ playlistId, added: ids.length, batches: 1 });
  }

  if (verb === "remove-items") {
    const playlistId = argOf(2);
    const ids = positional(3);
    // Come il CLI vero: nessun `--json`, una ricevuta di testo.
    finish(
      [
        "ricevuta - rimosso dalla playlist",
        `playlist: Playlist esistente (${playlistId})`,
        `tracce rimosse: ${ids.length}`,
        ids.map((id) => `${id}  traccia rimossa`).join("\n"),
      ].join("\n"),
    );
  }

  if (verb === "edit") {
    const playlistId = argOf(2);
    const title = valueAfter("--title");
    const privacy = valueAfter("--privacy");
    finish({
      playlistId,
      prima: { title: "Playlist esistente", privacy: "PRIVATE" },
      dopo: {
        title: title || "Playlist esistente",
        privacy: privacy || "PRIVATE",
      },
    });
  }

  if (verb === "delete") {
    const playlistId = argOf(2);
    finish({
      distrutto: {
        playlistId,
        title: "Playlist esistente",
        tracce: 2,
        videoIds: ["esist0000001", "esist0000002"],
      },
    });
  }

  fail(2, `sottocomando playlist sconosciuto: ${verb}`);
}

if (cmd === "sleep") {
  await sleep(Number(args[1] || "1500"));
  finish({ ok: true });
}

finish({ ok: true, args });
