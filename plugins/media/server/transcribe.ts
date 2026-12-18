import fs from "node:fs";
import { safeResolveUnder } from "@core/pi/paths";
import { workspaceDirFor } from "@core/workspace/paths";
import type { MediaService } from "./mediaService";
import type { YtDlpTranscriptService } from "./ytdlp";

/**
 * La trascrizione di un video, condivisa fra il tool `media_transcribe` dell'agente
 * `video` e la rotta `POST /api/media/videos/:id/transcribe` del pannello Video.
 *
 * Una sola implementazione: si scaricano i **soli sottotitoli** (it/en) con `yt-dlp`, si
 * scrive il markdown in `out/transcripts/<videoId>.md` nel workspace dell'istanza e il
 * video entra nel catalogo come `video` (senza sovrascrivere una traccia musicale con lo
 * stesso videoId). Gli errori di `yt-dlp` risalgono così come sono: chi chiama li mappa
 * nel proprio modo (esito per l'agente, status HTTP per la rotta).
 */

/** Cartella del workspace dove finiscono le trascrizioni (area scrivibile `out/`). */
export const TRANSCRIPTS_DIR = "out/transcripts";

export interface TranscribeToWorkspaceDeps {
  ytdlp: YtDlpTranscriptService;
  service: MediaService;
  instanceId: string;
  videoId: string;
  langs?: readonly string[];
  signal?: AbortSignal;
  /** Cartella dati: i workspace stanno in `<dataDir>/workspaces/<instanceId>`. */
  dataDir?: string;
}

export interface SavedTranscript {
  videoId: string;
  title: string;
  channelTitle: string | null;
  /** Lingua effettivamente scaricata (`it`, `en`, …). */
  language: string;
  /** Path relativo al workspace: `out/transcripts/<videoId>.md`. */
  path: string;
  lines: number;
  chars: number;
}

/** Il file del transcript esiste già nel workspace dell'istanza? */
export function transcriptFileExists(
  workspaceDir: string,
  videoId: string,
): boolean {
  try {
    const file = safeResolveUnder(
      workspaceDir,
      ...TRANSCRIPTS_DIR.split("/"),
      `${videoId}.md`,
    );
    return fs.existsSync(file);
  } catch {
    return false;
  }
}

/** Il path relativo del transcript di un video (sempre sotto `out/transcripts/`). */
export function transcriptRelativePath(videoId: string): string {
  return `${TRANSCRIPTS_DIR}/${videoId}.md`;
}

export async function transcribeVideoToWorkspace(
  deps: TranscribeToWorkspaceDeps,
): Promise<SavedTranscript> {
  const transcript = await deps.ytdlp.transcribe(deps.videoId, {
    ...(deps.langs ? { langs: deps.langs } : {}),
    ...(deps.signal ? { signal: deps.signal } : {}),
  });

  // Il documento è grande: sta nel workspace, non nel contesto del turno.
  const dir = safeResolveUnder(
    workspaceDirFor(deps.instanceId, deps.dataDir),
    ...TRANSCRIPTS_DIR.split("/"),
  );
  fs.mkdirSync(dir, { recursive: true });
  const fileName = `${transcript.videoId}.md`;
  const absolutePath = safeResolveUnder(dir, fileName);
  fs.writeFileSync(absolutePath, transcript.markdown, "utf8");

  // Il video trascritto entra nel catalogo come `video` (senza sovrascrivere una
  // traccia musicale con lo stesso videoId).
  if (!deps.service.getItemByVideoId(deps.instanceId, transcript.videoId)) {
    deps.service.upsertItem(deps.instanceId, {
      videoId: transcript.videoId,
      kind: "video",
      title: transcript.title,
      channelTitle: transcript.channelTitle,
    });
  }

  return {
    videoId: transcript.videoId,
    title: transcript.title,
    channelTitle: transcript.channelTitle,
    language: transcript.lang,
    path: transcriptRelativePath(transcript.videoId),
    lines: transcript.lines,
    chars: transcript.chars,
  };
}
