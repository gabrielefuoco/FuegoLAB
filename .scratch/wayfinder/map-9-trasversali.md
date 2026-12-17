# Mappa 9 — Trasversali: segreti, modello per agente, CLI con le istanze

`wayfinder:map` · aperta 2026-12-16 · convenzioni in [TRACKER.md](TRACKER.md) · ticket `208`–`210`

Nasce dal grilling dei temi trasversali (2026-12-16): le tre cose che non stanno in una singola app
ma che le app già mappate (Media, Briefing, Viaggetto, Studio) chiedono o chiederanno.

## Destination

Tre capacità del Core, decise a sé:

1. **Segreti delle istanze**: i plugin dichiarano i segreti che usano (es. `media.session`); il Core
   li custodisce cifrati e li dà solo al codice del plugin; **solo il titolare** li scrive dal
   pannello; mai verso il client, mai nel prompt, mai nei log.
2. **Modello per agente**: una definizione d'agente può dichiarare il suo modello (con fallback al
   globale) — niente tetti di spesa.
3. **Le rotte API e la CLI `fuego` con le istanze**: token dell'utente (vede le sue istanze) e
   `--instance <nome|id>` nei comandi, default = istanza di default dell'app; anche la porta
   `AUTOMATION` indica l'istanza.
4. **Accesso al web per tutti gli agenti**: l'estensione `pi-web-access` caricata nelle sessioni Pi,
   con SearXNG self-hosted sul mate e Brave/Tavily in rotazione.

## Notes

- **Core ↔ plugin**: tutte e quattro sono capacità del **Core** (segreti, modello per agente,
  rotte/CLI, accesso al web); i plugin le **dichiarano e usano** soltanto (un segreto in
  `PluginMeta`, un modello nell'`AgentMeta`, un tool nella tool policy).
- **Il primo consumatore dei segreti è Media** (sessione YouTube Music, `media.session`, ticket 197
  della mappa 6): è dell'istanza, la carica il titolare, in un'istanza condivisa tutti i membri usano
  quella sessione. La custodia è però del Core: qui il servizio.
- **Le altre cose del tema sono già decise o già fatte**: registrazione = `INVITE_CODE` globale come
  oggi (nessun lavoro); **routine** = la UI esiste già (`web/src/core/routines/RoutinesPage.tsx`) e
  va solo legata all'istanza (nota in 170/186); **backup** = fuori da questo giro; **presenza** = in
  memoria del server (mappa 8, 190).
- **Dipende da**: 170, 172 (istanze e membri). Va sereno con la mappa 4.
- **Skill da consultare**: `domain-modeling` (fatto).

## Decisions so far

Dal grilling dei trasversali (2026-12-16):

- [Segreti delle istanze](tickets/208-segreti-istanza.md) — **chiuso il 2026-12-17** (`38cb087`):
  servizio del Core: i plugin dichiarano i segreti, il Core li cifra e li custodisce, solo il
  titolare li scrive, il plugin li legge lato server. Mai al client, al prompt o ai log.
- [Modello per agente](tickets/209-modello-per-agente.md) — **chiuso il 2026-12-17** (`eec0bbf`):
  dichiarato dal plugin, fallback al globale; niente tetti di spesa.
- [CLI e rotte con l'istanza](tickets/210-cli-rotte-istanza.md) — **chiuso il 2026-12-17**
  (`344a463`): token dell'utente + `--instance` nei comandi, default l'istanza di default
  dell'app; la porta `AUTOMATION` indica l'istanza.
- [Accesso al web per tutti gli agenti](tickets/212-web-access-pi-web-access.md) — **chiuso il
  2026-12-17** (`9e069b1`): `pi-web-access` caricato nelle sessioni Pi, config in
  `data/pi-home/web-search.json`: SearXNG sul mate → Brave → Tavily in rotazione → Exa.
  — grilling 2026-12-16

Risolte nel giro corto (2026-12-16):

- **Modello per agente: in v1 solo il default dichiarato dal plugin** — nessun override dell'utente
  dalle impostazioni → 209.

Decisioni prese senza ticket (nessun lavoro):

- **Registrazione e invito al server**: restano `SIGNUP_MODE=invite` + `INVITE_CODE` globale; gli
  inviti a un'istanza sono un gesto a parte (fra utenti già registrati). Niente da fare.
- **Routine come prodotto**: la UI di creazione/modifica c'è già; resta solo lo scope all'istanza
  (già in 170 e 186).
- **Backup e ripristino**: fuori da questo giro (esiste la skill `backup-drive`).

## Not yet specified

<!-- vuota: nebbia chiusa il 2026-12-17, le voci sono in Out of scope -->

## Out of scope

- **Tetti di spesa / quote / budget** per istanza o per agente.
- **Registrazione aperta / inviti nominali**: si resta su `INVITE_CODE` globale.
- **Token per istanza** e **modello per istanza**: in v1 il token è della persona e il modello
  dell'agente.
- **Backup e ripristino**: fuori da questo giro.

- **Nebbia chiusa il 2026-12-17** (deciso: queste voci non si fanno; restano qui per memoria).
- **Chiave dei segreti persa o ruotata** (`SECRETS_KEY`): i segreti diventano illeggibili e vanno
  ricaricati a mano; come si ruota e se si documenta e basta — da decidere scrivendo 208.
- **Un token per istanza**: dare a uno script l'accesso a una sola istanza — rimandato, si apre se
  serve.
