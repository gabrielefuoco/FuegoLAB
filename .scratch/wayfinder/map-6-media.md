# Mappa 6 — Media: YouTube e YouTube Music, un motore e due viste

`wayfinder:map` · aperta 2026-12-16 · convenzioni in [TRACKER.md](TRACKER.md) · ticket `195`–`201`

Nasce dal brainstorming del 2026-12-16; le decisioni sono state prese nel grilling del 2026-12-16
(con `domain-modeling` → `CONTEXT.md`). Terza per priorità: è quella che dimostra di più (motore
unico, due viste, due agenti che si passano il testimone).

## Destination

Un solo **motore** (catalogo per `videoId`, **raccolte**, **proposte**) e **due agenti** nella stessa
app e nella stessa istanza — **`musica`** (YouTube Music: cerca, legge libreria e history, propone
raccolte e like) e **`video`** (canali seguiti, trascrizioni con yt-dlp, riassunti in chat, e quando
trova un artista ne scrive una proposta al `musica`). Ogni modifica (like, raccolta) è una
**proposta** da confermare, mai una scrittura diretta. Il **pannello segue l'agente attivo**
(Musica → raccolte e coda delle proposte; Video → canali e video). Tutto sul server: il plugin
chiama il CLI `ytm` e la sessione di Brave si carica dal pannello.

## Notes

- **Core ↔ plugin**: segreti (208), istanze, notifiche, pannello per agente (195), HITL, artefatti →
  **Core**. Il **plugin Media** porta il motore di dominio (catalogo, raccolte, canali, proposte), il
  wrapper `ytm`/yt-dlp (subprocess), i due agenti e i loro pannelli.
- **Da dove viene**: skill `youtube-music` (`C:/Users/gabri/.agents/skills/youtube-music`, CLI `ytm`
  in `bin/ytm.py` + `bin/ytmlib/`, ~3200 righe: `auth`, `doctor`, `search`, `like`/`unlike`,
  `playlist …`, `library`, `history`, `migrate`, `decide`) e skill `youtube-transcribe`
  (`yt_sub.py`: catalog → subs → clean → sintesi).
- **Il motore**: un catalogo di **item** per `videoId` (lo stesso id per un video e per la sua
  traccia musicale), le **raccolte** (locali, con eventuale id remoto su YouTube Music) e le
  **proposte** (HITL: creare/aggiungere/togliere, like/unlike). Trova / organizza / riassume = lo
  stesso giro.
- **Le regole della skill diventano confini di tool**: la sessione non si ripara da sola, la porta
  di debug non si passa mai, i dati di sessione non si stampano, output ASCII, distruttivi con
  ricevuta, **nessuna concorrenza** (le chiamate parallele a InnerTube danno 429: il wrapper
  serializza). L'agente non può fare ciò che non esiste come tool.
- **Split per macchina risolto**: **tutto sul server** — il plugin esegue `ytm` sulla macchina di
  FuegoLAB e la sessione (`ytm auth --from-file`) si carica dal pannello; il video side (RSS/yt-dlp)
  è pubblico. Il sandbox e bash non entrano: l'agente vede solo i tool.
- **Fondamenta che questa mappa porta con sé**: il **pannello per agente** (195) — regola generale
  del prodotto, non eccezione di Media; il workspace e gli artefatti restano comuni, i tool sono
  dell'agente. Serve 170/171 per le istanze.
- **Dipende da**: 170, 171 (istanze e `instanceId`); 174 (HITL dell'istanza); 181/182 (artefatti e
  renderer, per i riassunti salvati).
- **Skill da consultare**: `domain-modeling` (globale), `grilling` (fatto), `ponytail`.

## Decisions so far

Dal grilling del 2026-12-16:

- [Pannello per agente](tickets/195-pannello-per-agente.md) — **chiuso il 2026-12-17** (`d861e07`):
  ogni agente ha il suo pannello; il pannello condiviso è l'eccezione; workspace/artefatti comuni,
  tool dell'agente.
- [Plugin Media: catalogo, raccolte, canali](tickets/196-plugin-media-catalogo-raccolte.md) —
  **chiuso il 2026-12-17** (`c06fe76`): schema e rotte dell'istanza Media (una di default, «I miei
  media»).
- [Le mani: il plugin chiama `ytm`](tickets/197-mani-ytm-sessione.md) — **chiuso il 2026-12-17**
  (`24c81fc`): CLI pinnato, wrapper serializzato, codici 0/1/2/3, **login in WebView/helper locale**
  (modello BitChord) → segreto d'istanza, `doctor`.
- [L'agente `musica`](tickets/198-agente-musica.md) — **chiuso il 2026-12-17** (`b8a393c`): i tool
  (cerca, libreria, history, propone raccolte e like con card HITL) e il prompt.
- [L'agente `video`](tickets/199-agente-video.md) — canali seguiti, catalogo video, trascrizioni
  yt-dlp, riassunti in chat, la proposta al `musica`.
- [I pannelli dei due agenti](tickets/200-pannelli-media.md) — Musica (raccolte, coda delle
  proposte) e Video (canali, video); sessione e stato in impostazioni.
- [Media end-to-end e documentazione](tickets/201-media-e2e-docs.md) — il giro con CLI finto e i
  docs.

Risolte nel grilling delle nebbie (2026-12-16):

- **La sessione di YouTube Music è dell'istanza** e la carica **solo il titolare** dalle
  impostazioni; in un'istanza condivisa tutti i membri usano quella sessione (le scritture vanno
  sull'account del titolare), con un avviso quando si aggiunge un membro a un'istanza Media → 197, 200.
- **Una raccolta è un insieme di `videoId`** e può mescolare brani e video → 196.
- **Le playlist già esistenti su YouTube Music** si leggono e si **modificano con proposta** in v1 →
  196, 198.
- **Il catalogo non si pota** in v1; la ricerca musicale usa `ytm search` (con la sessione) → 198.
- **Sessione morta a metà turno**: il tool risponde con un errore tipizzato e leggibile («Sessione
  YouTube Music scaduta»), l'agente si ferma e lo dice in chat rimandando alle impostazioni;
  impostazioni/pannello mostrano «sessione morta» con la data e il caricamento del file; **nessun
  retry automatico** → 197, 200.

Decisioni prese senza ticket, sempre nel grilling del 2026-12-16:

- **Due agenti, chiamati `musica` e `video`**: ognuno con i suoi tool e il suo pannello; stessa
  istanza, stessi dati. Il «passaggio» è una proposta scritta nel motore.
- **Una istanza di default** («I miei media»), il «+» per casi speciali; libreria e history stanno
  lì.
- **Tutto sul server**: `ytm` gira dove gira FuegoLAB; la sessione di Brave si carica dal pannello.
- **Il plugin chiama il CLI `ytm`** (subprocess) e l'agente vede solo i tool: zero riscrittura.
- **I riassunti stanno in chat**; se l'agente vuole li salva come `.md`/artefatto.
- **La migrazione da Spotify è fuori da v1**.
- **Nessuna routine in v1**: si chiede in chat.
- **Le fonti sono dell'app** (i canali seguiti di Media sono una sua lista, non quella di Briefing).

## Not yet specified

<!-- in scope, ma non abbastanza nitido per un ticket -->

- **La sessione di YouTube Music va rivista (detto l'utente il 16/12): quella della skill (cookie di
  Brave esportati a mano, `ytm auth --from-file`) è fragile — scade, chiede Brave, non si rinnova da
  sola. Prima di 197 guardare come fanno i client open source (BitChord, InnerTune/Metrolist,
  th-ch/youtube-music): login dall'app (webview che cattura la sessione) o device code/OAuth.
  Candidata a diventare una decisione a sé.**

## Out of scope

- **La migrazione da Spotify** (gruppi di decisione, `decide`, `migrate --apply`): flusso a sé,
  si aggiunge dopo.
- **Un player dentro FuegoLAB**: si organizza e si propone; l'ascolto resta su YouTube Music.
- **Scaricare audio/video**: si lavora con metadati, raccolte e sottotitoli (yt-dlp per i soli
  sottotitoli).
- **Una routine** (digest settimanale dei canali): per ora si chiede in chat.
- **Un aggregatore di altri servizi** (Spotify in ascolto, Apple Music): Spotify resta solo una
  sorgente di migrazione futura.
- **Riparare la sessione di Brave da soli**: `ytm auth` resta un gesto dell'utente (fuori dal
  pannello si carica solo il file).
- **Offline / player mobile**.
