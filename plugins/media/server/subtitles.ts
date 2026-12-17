/**
 * Pulizia dei sottotitoli grezzi (SRT/VTT) in markdown leggibile — port di `yt_sub.py`
 * (`strip_srt` + `clean`) della skill `youtube-transcribe`, senza dipendenze.
 *
 * Regole: via indici, tempi, tag inline (`<c>`, `<00:00:00.320>`), intestazioni VTT,
 * righe vuote e duplicati consecutivi (le caption automatiche ripetono la stessa riga
 * mentre scorrono). Quello che resta è prosa, una riga per cue.
 */

/** Tag inline VTT (`<c>`, `<v Speaker>`, timestamp `<00:00:00.320>`). */
const INLINE_TAG_RE = /<[^>]*>/g;

/** Riga di tempo di un cue (`00:00:00.000 --> 00:00:02.000 ...`). */
const CUE_TIMING_RE = /^\d{1,2}:\d{2}(?::\d{2})?[.,]\d{2,3}\s+-->\s+/;

/** Intestazioni VTT che non sono parlato. */
const VTT_HEADER_RE = /^(WEBVTT|STYLE|REGION)(\s.*)?$/;

/**
 * Estrae le righe di parlato da un SRT/VTT grezzo.
 * Restituisce un array (vuoto se il file non conteneva testo).
 */
export function cleanSubtitleText(raw: string): string[] {
  const out: string[] = [];
  let prev: string | null = null;

  for (const rawLine of raw.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line) continue;

    // Indice del cue (SRT) o identificatore numerico del blocco.
    if (/^\d+$/.test(line)) continue;
    // Timing del cue (eventuali impostazioni `align:`/`position:` stanno sulla stessa riga).
    if (CUE_TIMING_RE.test(line) || line.includes("-->")) continue;
    // Intestazioni e blocchi di stile del WebVTT.
    if (VTT_HEADER_RE.test(line)) continue;
    if (/^(Kind|Language):/i.test(line)) continue;
    if (line.startsWith("NOTE ")) continue;
    // Un blocco NOTE può proseguire su più righe finché non è vuoto: qui la riga vuota
    // è già stata saltata, quindi bastano le righe che iniziano con NOTE.

    line = line.replace(INLINE_TAG_RE, "").trim();
    if (!line) continue;
    if (line === prev) continue;

    prev = line;
    out.push(line);
  }

  return out;
}

function oneLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export interface TranscriptMarkdownInput {
  videoId: string;
  title: string;
  channelTitle?: string | null;
  lang: string;
  lines: readonly string[];
}

/**
 * Compone il markdown della trascrizione: intestazione con titolo, link al video, canale
 * e lingua, poi il parlato pulito. Documento grande: lo legge il modello dal workspace,
 * non viaggia nel contesto del turno.
 */
export function transcriptToMarkdown(input: TranscriptMarkdownInput): string {
  const title = oneLine(input.title) || input.videoId;
  const header: string[] = [
    `# ${title}`,
    "",
    `- Video: https://youtu.be/${input.videoId}`,
  ];
  const channel = input.channelTitle ? oneLine(input.channelTitle) : "";
  if (channel) header.push(`- Canale: ${channel}`);
  header.push(`- Lingua: ${input.lang}`, "", "## Trascrizione", "");

  const body = input.lines.join("\n").trim();
  return `${header.join("\n")}${body}\n`;
}
