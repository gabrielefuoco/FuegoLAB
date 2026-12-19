/**
 * Finto `yt-dlp` per i test di Media (ticket 199, 201): uno script bun (eseguito con
 * `process.execPath`, niente shebang) che risponde agli stessi argomenti del vero.
 * Nessuna rete, nessun binario da installare.
 *
 * Chi lo usa lo scrive in un file temporaneo (`fake-ytdlp.ts`) e lo passa al wrapper come
 * `command: [process.execPath, fakeBin]`. I sottotitoli finti nominano **Lucio Battisti** e
 * «La canzone del sole»: è l'artista che lo scenario e2e di Media si passa dal `video` al
 * `musica`.
 */
export const FAKE_YT_DLP_SCRIPT = `
import fs from "node:fs";

const IT_VTT = \`WEBVTT
Kind: captions
Language: it

00:00:00.000 --> 00:00:02.000
<v Speaker>Ciao a tutti

00:00:02.000 --> 00:00:04.000
Ciao a tutti

00:00:04.000 --> 00:00:06.000
Oggi parliamo di <c>Lucio Battisti</c>

00:00:06.000 --> 00:00:08.000
e del brano La canzone del sole.
\`;

const EN_VTT = \`WEBVTT
Language: en

00:00:00.000 --> 00:00:02.000
Hello everyone
\`;

const args = process.argv.slice(2);
const url = args[args.length - 1] ?? "";
const has = (flag) => args.includes(flag);
const valueAfter = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] ?? "" : "";
};

// 429 / gating anti-bot: il wrapper deve classificare e fermarsi.
if (url.includes("ratelimit")) {
  console.error("ERROR: HTTP Error 429: Too Many Requests");
  process.exit(1);
}
if (url.includes("gated")) {
  console.error("ERROR: Sign in to confirm you're not a bot. Use --cookies-from-browser.");
  process.exit(1);
}

// Download dei sottotitoli: scrive <base>.<lang>.vtt nella cartella di -o.
if (has("--write-subs") || has("--write-auto-subs")) {
  const id = url.split("/").pop() ?? "";
  const outBase = valueAfter("-o").replace("%(id)s", id);
  const langs = valueAfter("--sub-langs").split(",").filter(Boolean);
  for (const lang of langs) {
    fs.writeFileSync(outBase + "." + lang + ".vtt", lang === "it" ? IT_VTT : EN_VTT);
  }
  process.exit(0);
}

// Sonda del video: metadati + lingue disponibili.
if (has("--skip-download") && has("--dump-single-json")) {
  const id = url.split("/").pop() ?? "";
  if (id.includes("nosubs")) {
    console.log(JSON.stringify({ id, title: "Senza sottotitoli", channel: "Canale di prova", subtitles: {}, automatic_captions: {} }));
    process.exit(0);
  }
  console.log(JSON.stringify({
    id,
    title: "Video di prova",
    channel: "Canale di prova",
    subtitles: { it: [{ ext: "vtt" }] },
    automatic_captions: { en: [{ ext: "vtt" }] },
  }));
  process.exit(0);
}

// Catalogo leggero del canale o playlist account (WL/LL): id + titolo, uno per riga (tab).
if (has("--flat-playlist") && has("--print")) {
  if (url.includes("list=WL") || url.includes("list=LL")) {
    if (process.env.FAKE_YT_DLP_AUTH_FAIL === "1") {
      console.error("ERROR: Login required");
      process.exit(1);
    }
    const cookiesFile = valueAfter("--cookies");
    if (!cookiesFile || !fs.existsSync(cookiesFile)) {
      console.error("ERROR: Login required: cookies mancanti");
      process.exit(1);
    }
    if (url.includes("list=WL")) {
      console.log("vidWL000001\\tVideo da vedere\\tCanale WL\\thttps://img.example/wl1.jpg");
      console.log("vidWL000002\\tAltro da vedere\\tNA\\tNA");
    } else {
      console.log("vidLL000001\\tVideo piaciuto\\tCanale LL\\thttps://img.example/ll1.jpg");
    }
    process.exit(0);
  }
  console.log("vidCiao001\\tCiao dal canale");
  console.log("vidCiao002\\tSecondo video");
  console.log("vidCiao002\\tDuplicato ignorato");
  process.exit(0);
}

// Risoluzione del canale: channel_id + nome proposto.
if (has("--flat-playlist") && has("--dump-single-json")) {
  if (url.includes("@canale-di-prova") || url.includes("UCprova123456")) {
    console.log(JSON.stringify({
      _type: "playlist",
      channel_id: "UCprova123456",
      channel: "Canale di prova",
      title: "Canale di prova - Videos",
      entries: [],
    }));
    process.exit(0);
  }
  console.error("ERROR: This channel does not exist");
  process.exit(1);
}

console.error("fake yt-dlp: argomenti non supportati: " + args.join(" "));
process.exit(2);
`;
