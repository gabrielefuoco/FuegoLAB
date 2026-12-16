# Mappa 6 — Media: YouTube e YouTube Music, un motore e due viste

`wayfinder:map` · aperta 2026-12-16 · convenzioni in [TRACKER.md](TRACKER.md) · ticket `19x`

Nasce dal brainstorming del 2026-12-16. Terza per priorità: è quella che dimostra di più (motore
unico, due viste, due agenti che si passano il testimone).

## Destination

Un solo **motore** (catalogo di item per `videoId`, raccolte, proposte) e **due viste** sopra —
**Musica** (YouTube Music: raccolte, migrazione da Spotify, decisioni, history) e **Video** (canali,
da vedere, digest) — con due agenti, **Curatore** e **Canali**: il Curatore trova e organizza,
l'agente Canali legge i sottotitoli e riassume. Ogni modifica (like, playlist, migrazione) è una
**proposta** da confermare, mai una scrittura diretta. Un video che cita un artista diventa una
proposta per il Curatore: due agenti, una app.

## Notes

- **Da dove viene**: skill `youtube-music` (`C:/Users/gabri/.agents/skills/youtube-music`, CLI `ytm`
  con `bin/ytmlib`: `auth`, `doctor`, `search`, `like`/`unlike`, `playlist …`, `library`, `history`,
  `migrate`, `decide`) e skill `youtube-transcribe` (`yt_sub.py`: catalog → subs → clean → sintesi).
- **Il motore**: `item` (videoId: è lo stesso id per un video e per la sua traccia musicale),
  `raccolta` (locale, con eventuale id remoto), `proposta` (aggiungi / migra / togli), `digest`
  (riassunto attaccato a un item). Trova / organizza / riassume = lo stesso giro.
- **Le regole della skill diventano confini di tool**: la sessione non si ripara da sola, la porta di
  debug non si passa mai, i dati di sessione non si stampano, output ASCII, distruttivi con ricevuta.
  L'agente non può fare ciò che non esiste come tool.
- **Split per macchina** (la decisione più importante): il video side (RSS dei canali + yt-dlp per i
  sottotitoli) è tutto lato server, senza login, cron-friendly. La musica ha bisogno della sessione
  di Brave → `ytm` gira dove c'è Brave. Il cervello (proposte, digest) sta in FuegoLAB; le mani
  (apply) stanno dove c'è il browser.
- **Dipende da**: istanze d'agente (una raccolta è un'istanza o solo una riga con un nome?) e, più
  tardi, passaggio agente→agente; markdown ricco per i digest.
- Skill da consultare: `domain-modeling` per il vocabolario, `grilling` per lo split di macchina.

## Decisions so far

Presa a monte, in brainstorming (2026-12-16), senza ticket:

- **Un solo motore, due viste**: Musica e Video vedono gli stessi oggetti, il `kind` decide la vista
  di default.
- **Tutto è una proposta**: il Curatore non scrive su YouTube Music; produce proposte, il pannello le
  mostra, l'utente conferma (è già il modello di `migrate`/`decide`).
- **Due agenti**: Curatore (musica) e Canali (video, sottotitoli → digest).
- **Il video side sta lato server**, senza auth (RSS + yt-dlp); la musica resta dove c'è Brave.
- **Il riassunto si attacca all'item** (digest) e diventa ricercabile.

## Not yet specified

<!-- in scope, ma non abbastanza nitido per un ticket -->

- **Come si applicano le mani della musica**: `ytm` in locale sullo stesso PC del browser, o sessione
  caricata dal pannello (`ytm auth --from-file`), o FuegoLAB in locale. La decisione vale più di
  tutte le altre.
- **Chi possiede "canali seguiti"**: se Briefing arriva prima, la tabella delle fonti è di Briefing e
  questa mappa legge; viceversa si inverte.
- **Ricerca musicale**: il catalogo YTM (serve la sessione) o la ricerca pubblica yt-dlp (no auth)?
- **Passaggio agente → agente**: "l'agente Canali propone al Curatore". Serve un tool di handoff, o
  basta che il Canali scriva una proposta nel motore con `origin: canali`?
- **Una raccolta è un'istanza?** Le raccolte hanno un nome e attraversano le chat: l'istanza d'agente
  le serve o basta una tabella con un nome?
- **La migrazione da Spotify**: lo stato dei `decide` (accept-suggested / take N / skip) dove vive, in
  `ytm` o nel plugin?
- **Quanto `ytm` resta un CLI**: lo si chiama dal sandbox via `bash` (fidandosi dei codici 0/1/2/3) o
  si riscrive come servizio del plugin?

## Out of scope

- **Scaricare audio/video**: si lavora con metadati, playlist e sottotitoli (yt-dlp per i soli subs).
- **Un player musicale dentro FuegoLAB**: si organizza e si propone; l'ascolto resta su YouTube Music.
- **Un aggregatore di altri servizi** (Spotify in ascolto, Apple Music, ecc.): una integrazione per
  volta; Spotify resta solo come sorgente di migrazione.
- **Riparare la sessione di Brave da soli**: `ytm auth` resta un gesto dell'utente.
