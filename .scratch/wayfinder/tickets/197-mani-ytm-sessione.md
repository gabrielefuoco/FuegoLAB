---
id: 197
title: "Le mani: il plugin chiama il CLI `ytm` (subprocess, serializzato) e la sessione si carica dal pannello"
label: wayfinder:task
status: open
assignee: null
blocked_by: [196]
milestone: M12
created: 2026-12-16
closed: null
---

## Question

> **Da rivedere prima di scrivere codice** (detto l'utente il 16/12): la sessione cookie-di-Brave
> esportata a mano e' fragile. Va ripensata guardando i client open source (BitChord,
> InnerTune/Metrolist, th-ch/youtube-music): login dall'app (webview) o device code/OAuth.
> Vedi la nebbia della mappa 6.

Deciso nel grilling del 2026-12-16 (mappa 6): **tutto sul server** e **il plugin chiama il CLI
`ytm`** (subprocess) — l'agente vede solo i tool, il sandbox e bash non entrano.

- Wrapper del CLI (`bin/ytm.py` + `bin/ytmlib/`): una funzione per ogni comando che serve
  (`doctor`, `search`, `library`, `history`, `playlist list|show`, `like`, `unlike`,
  `playlist create|add|remove-items|edit|delete`), invocati con `--json` dove c'è. Si parsa lo
  stdout; i **codici di uscita** sono il contratto: `0` ok, `1` sessione morta, `2` errore d'uso,
  `3` rate limit / gating anti-bot → errori tipizzati verso i tool.
- **Serializzazione**: le chiamate a `ytm` non sono concorrenti (le chiamate parallele a InnerTube
  danno 429 immediati) — una coda/mutex attorno al processo; le scritture più lente (pacing dentro
  il CLI, `bin/ytmlib/config.py`).
- **La sessione**: è **dell'istanza** (segreto custodito dal Core, vedi mappa 9 / 208) e la carica
  **solo il titolare** dal pannello/impostazioni (`ytm auth --from-file PATH`). In un'istanza
  condivisa **tutti i membri usano quella sessione** — le scritture vanno sull'account YouTube del
  titolare — con un avviso chiaro quando si aggiunge un membro a un'istanza Media. Il file sta
  **fuori dal workspace** (l'agente non lo legge, non finisce nei log né negli errori). Lo stato si
  legge con `ytm doctor` (viva / morta: `yt_li`). Una sessione morta **non si ripara da sola**:
  errore chiaro, si ferma.
- **Installazione**: python + `uv` + il codice di `ytm` (la skill) + `yt-dlp` — dove (immagine del
  server? host del mate?) e come si aggiornano. Decidere e documentare nel README.
- Niente tool che esponga `auth` o la porta di debug; output ASCII.
- Test: un finto `ytm` (script) che risponde coi codici 0/1/2/3 — il wrapper mappa gli errori bene,
  serializza le chiamate, non stampa mai la sessione.

## Material

- `C:/Users/gabri/.agents/skills/youtube-music/` — `bin/ytm.py`, `bin/ytmlib/` (`client.py`,
  `cmds_*.py`, `config.py` pacing, `out.py` ASCII, `errors.py`), `SKILL.md` (regole, tabella `yt_li`)
- `plugins/media/server/` (da 196)
- `server/src/core/process/` o `sandbox/` — come si lancia un processo sul server
- `server/src/core/workspace/` — dove NON mettere la sessione

## Acceptance / Done when

- Il wrapper esegue i comandi con `--json`, mappa 0/1/2/3 in esiti tipizzati, serializza (due
  chiamate parallele non partono insieme: test con un finto CLI che lo verifica), e non fa mai
  uscire la sessione in log/errori.
- La sessione si carica dal pannello e `doctor` ne dice lo stato; con sessione morta un tool
  risponde «sessione morta» e non tenta nulla.
- Installazione documentata e riproducibile; `bun run typecheck && bun test` verdi.

## Risks

- Se `ytm` gira nel container del server, la sessione e `.data` vanno su un volume persistente; se
  gira sull'host, il server deve poterlo lanciare (utente, permessi, path).
- 3200 righe di CLI esterno: la versione va fissata (pin) e il wrapper testato coi codici, non coi
  testi.
