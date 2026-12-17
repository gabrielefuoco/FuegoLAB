---
name: briefing-fonti
description: Reference della skill briefing — gestire le fonti: elenco, aggiunta da un URL (discovery del feed), tier, active, rinomina.
---

# Le fonti del Briefing

Le fonti sono dell'**istanza** dell'app Briefing: ogni istanza ha le sue. I tool:

| Tool | Cosa fa |
| --- | --- |
| `briefing_list_sources()` | elenca id, nome, url, kind (`rss`/`youtube`), tier, active, category, ultimo fetch |
| `briefing_add_source({ url, name?, tier?, category?, active? })` | ricava e valida il feed da un URL, propone il nome, crea la fonte |
| `briefing_set_source({ source, tier?, active?, name? })` | modifica una fonte: `source` è l'id o il nome esatto |

## Aggiungere una fonte da un URL

1. Chiama `briefing_add_source({ url })` con l'URL che ha dato la persona (o quello che hai
   trovato). Il tool fa da solo:
   - **canale o handle YouTube** → feed XML nativo del canale
     (`youtube.com/feeds/videos.xml?channel_id=…`), ricavando l'id dalla pagina per gli handle;
   - **sito/blog** → `<link rel="alternate" type="application/rss+xml|atom+xml">` nella
     pagina, altrimenti probing di `/feed` e `/rss` sull'origine;
   - **feed già pronto** (RSS/Atom) → lo valida così com'è.
   La validazione è una chiamata sola: il feed deve rispondere 200 e riconoscersi come
   RSS/Atom. Il nome proposto è il titolo del feed (o l'host).
2. Se l'output è `status: "ok"`, riporta in chat nome, url, kind e tier, e i dati del feed
   (`items`, `latestPublishedAt`). Se la persona non ha detto il tier, la fonte nasce
   `normal`: chiedi (o proponi) se la vuole `important`.
3. Se `status: "error"`, **leggi `reason` e `message`** e riferiscili senza inventare:
   - `invalid_url` — non è un URL http(s);
   - `unsupported` — è il link di un video/playlist YouTube: serve il canale
     (`youtube.com/@nome` o `youtube.com/channel/UC…`);
   - `no_feed` — la pagina esiste ma non dichiara un feed e `/feed`, `/rss` non ne danno uno;
   - `fetch_failed` — il sito non risponde;
   - `not_created` — il feed è valido ma la fonte non si è salvata (es. esiste già lo stesso
     URL nell'istanza): dillo e fermati.
   In questi casi non creare la fonte a mano e non inventare un URL di feed: proponi
   l'URL alternativo (es. la pagina `/feed`) e fallo provare.

Prima di aggiungere, `briefing_list_sources()`: se la fonte c'è già, aggiorna quella con
`briefing_set_source` invece di aggiungerne un doppione.

## Tier, sospensione, rinomina

- `tier: "important"` — candidata a **In evidenza** nel briefing: gli item non finiscono
  nel filtro qualità/rumore. Usalo per blog personali e canali a basso volume ad alto valore.
- `tier: "normal"` — default: gli item passano dal filtro e vanno nel **Radar per tema**.
- `active: false` — sospende la fonte senza cancellarla (il prossimo fetch la salta).
- `name: "…"` — rinomina. Se il nome non è univoco, `source` va passato come **id**.

Non c'è un tool per cancellare una fonte: per toglierla definitivamente si usa il pannello
Fonti dell'app.
