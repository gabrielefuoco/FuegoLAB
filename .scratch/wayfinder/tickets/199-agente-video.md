---
id: 199
title: "L'agente `video`: canali seguiti, catalogo video, trascrizioni yt-dlp e la proposta al `musica`"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [196, 174]
milestone: M12
created: 2026-12-16
closed: 2026-12-17
---

## Question

La definizione d'agente `video` (nome «Video») del plugin Media (grilling del 2026-12-16): i canali
seguiti, le trascrizioni dei video, i riassunti in chat e — quando trova un artista — la proposta
al `musica`. Tutto pubblico, senza sessione: `yt-dlp` per i sottotitoli (niente audio/video).

- **Canali seguiti**: `media_list_channels`, `media_add_channel` (dato l'URL o l'handle →
  channel_id/feed, validato; il nome lo propone), `media_remove_channel`. La lista è di Media (tabella
  `media_channels` di 196), non di Briefing.
- **Video del canale**: `media_channel_videos` (catalogo leggero: id + titolo, via yt-dlp o feed
  nativo) → gli item entrano in `media_items` con `kind: video`.
- **Trascrizione**: `media_transcribe(videoId)` — solo sottotitoli (`it`/`en`, delay fra i video per
  non farsi bloccare, come `yt_sub.py`), pulizia in markdown.
- **Riassunto**: in **chat** (comportamento standard, nessun salvataggio): se l'agente vuole, salva
  un `.md` e lo registra come artefatto (i tool del Core: `write` + `save_artifact`).
- **La proposta al `musica`**: quando la trascrizione nomina un artista/brano, il `video` scrive una
  proposta nel motore (con `origin: video`) che il `musica` vede/riprende — nessun tool di handoff.
- **Installazione di `yt-dlp`**: dove (con 197: immagine/host) e come si aggiorna.

## Material

- `C:/Users/gabri/.agents/skills/youtube-transcribe/SKILL.md` + `yt_sub.py` — catalog → subs → clean →
  sintesi (delay, it+en, nessun ffmpeg)
- `plugins/media/server/` (da 196), `tickets/197`, `tickets/174`, `tickets/182`
- `C:/Users/gabri/.agents/skills/rss-feed/scripts/manage_feeds.py` — come si deriva il feed di un
  canale da un handle/URL

## Acceptance / Done when

- Aggiunto un canale, `media_channel_videos` ritorna i video nuovi (con finti `yt-dlp`); la
  trascrizione di un video finto produce markdown pulito; il riassunto lo dice in chat.
- Una proposta scritta dal `video` compare nel motore con `origin: video` (test).
- `bun run typecheck && bun test` verdi.

## Risks

- Non c'è sessione: se YouTube blocca/ritarda (429, gating) il tool lo dice e si ferma, senza
  insistere.
- Le trascrizioni sono documenti grandi: vanno in workspace/artefatto, non nel contesto del prompt.

## Resolution

Risolto il 2026-12-17 (slave pi, commit `49ef6ce`; `e729d73` aggiunge `video` all'istanza di default di Media): agente `video` («Video») del plugin Media (definizione server + manifest web) con prompt e limiti (nessuna sessione, solo sottotitoli, su 429/gating si ferma); wrapper `yt-dlp` serializzato con delay anti-ban ed errori tipizzati (`rate_limited`, `no_subtitles`), pulizia VTT/SRT in markdown; 6 tool — `media_list_channels`, `media_add_channel`, `media_remove_channel`, `media_channel_videos`, `media_transcribe` (scrive in `out/transcripts/...`), `media_propose_music` (HITL `media.music_proposal` con `origin: "video"`) — + handler HITL; README con installazione/aggiornamento di `yt-dlp`. 13 test con finto `yt-dlp`. Su master `bun run typecheck && bun test` verdi.
