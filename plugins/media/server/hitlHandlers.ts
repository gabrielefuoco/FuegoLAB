import { Type, type Static } from "typebox";
import { buildDedupeKey } from "@core/hitl/dedupeKey";
import { defineHitlHandler } from "@core/hitl/handlerTypes";
import type { HitlHandler } from "@core/registry/types";

/**
 * Proposte HITL del plugin Media (ticket 199).
 *
 * L'agente `video`, quando una trascrizione nomina un artista o un brano, **non** scrive
 * nulla in una raccolta: lascia una proposta `media.music_proposal` con `origin: "video"`
 * nel motore (`pending_actions`). Il `musica` (198) la vede tra le sue proposte e decide;
 * qui la conferma è una ricevuta — nessuna scrittura diretta sul catalogo musicale.
 */
export const MEDIA_MUSIC_PROPOSAL_ACTION_TYPE = "media.music_proposal";

export const MediaMusicTrackSchema = Type.Object({
  artist: Type.String({ minLength: 1, maxLength: 200 }),
  title: Type.String({ minLength: 1, maxLength: 300 }),
  note: Type.Optional(Type.Union([Type.String({ maxLength: 500 }), Type.Null()])),
});

export const MediaMusicProposalPayloadSchema = Type.Object({
  origin: Type.Literal("video"),
  videoId: Type.String({ minLength: 1, maxLength: 64 }),
  videoTitle: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  artists: Type.Array(Type.String({ minLength: 1, maxLength: 200 }), {
    minItems: 1,
  }),
  tracks: Type.Optional(Type.Array(MediaMusicTrackSchema)),
  note: Type.Optional(Type.Union([Type.String({ maxLength: 2000 }), Type.Null()])),
});

export type MediaMusicTrack = Static<typeof MediaMusicTrackSchema>;
export type MediaMusicProposalPayload = Static<
  typeof MediaMusicProposalPayloadSchema
>;

export interface MediaMusicProposalResult {
  acknowledged: true;
  origin: "video";
  videoId: string;
  artists: string[];
  trackCount: number;
}

/**
 * Identità della proposta: il video di origine + gli artisti nominati (ordinati).
 * Stesso video e stessi artisti nello stesso turno = una sola card. Senza artisti
 * l'identità è troppo debole: nessuna deduplica (`null`).
 */
export function mediaMusicProposalDedupeKey(
  payload: {
    videoId?: string | null;
    artists?: readonly string[] | null;
  },
): string | null {
  const videoId = payload.videoId?.trim();
  const artists = (payload.artists ?? [])
    .map((artist) => artist.trim())
    .filter((artist) => artist.length > 0);
  if (!videoId || artists.length === 0) return null;
  return buildDedupeKey([
    "media-music-video",
    videoId,
    [...artists].sort().join(" / "),
  ]);
}

export function createMediaHitlHandlers(): Record<string, HitlHandler> {
  return {
    [MEDIA_MUSIC_PROPOSAL_ACTION_TYPE]: defineHitlHandler({
      payloadSchema: MediaMusicProposalPayloadSchema,
      computeDedupeKey: mediaMusicProposalDedupeKey,

      // Nessuna scrittura di dominio: la proposta del `video` è un promemoria per il
      // `musica`. Alla conferma si restituisce solo la ricevuta di cosa è stato preso in
      // carico (e il `musica` la riprende dalle sue proposte).
      commit(_tx, _plan, { editedPayload }): MediaMusicProposalResult {
        const payload = editedPayload as MediaMusicProposalPayload;
        return {
          acknowledged: true,
          origin: payload.origin,
          videoId: payload.videoId,
          artists: [...payload.artists],
          trackCount: (payload.tracks ?? []).length,
        };
      },
    }),
  };
}

export const mediaHitlHandlers = createMediaHitlHandlers();
