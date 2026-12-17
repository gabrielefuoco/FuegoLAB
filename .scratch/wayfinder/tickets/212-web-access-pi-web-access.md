---
id: 212
title: "Accesso al web per tutti gli agenti: l'estensione pi-web-access in FuegoLAB, SearXNG sul mate e Brave/Tavily in rotazione"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: M14
created: 2026-12-16
closed: 2026-12-17
---

## Question

Deciso nel grilling del 2026-12-16 (dopo Briefing e Media): l'accesso al web è **per tutti gli
agenti**, e si ottiene caricando **`pi-web-access`** (lo stesso pacchetto che usa l'harness di
sviluppo) nelle sessioni Pi di FuegoLAB — zero reimplementazione, con i suoi provider e fallback.

- **Caricare l'estensione**: oggi `DefaultResourceLoader` nell'adapter Pi ha `noExtensions: true` e i
  tool arrivano da `customTools` + `allowedToolNames`. Va tolto quel muro per l'estensione
  `pi-web-access` (pin della versione, 0.48.x) e i suoi tool (`web_search`, `fetch_content`, …)
  vanno aggiunti alla **tool policy** (`server/src/core/pi/toolPolicy.ts`,
  `resolveAgentToolPolicy`) così che ogni agente con workspace li abbia (o per-agente, se serve
  escluderli).
- **Configurazione**: `data/pi-home/web-search.json` (l'`agentDir` del server, non `~/.pi/agent`),
  generata o seminata all'avvio da `.env`: ordine dei fornitori **SearXNG → Brave → Tavily → Exa
  (keyless)**, `ssrf` come nel mio harness, `web-search-cache`.
- **Fornitori**: un **SearXNG self-hosted sul mate** (container nel `docker-compose.yml`, URL in
  env) come primo; **Brave e Tavily con liste di chiavi in rotazione** (si passa alla prossima su
  429/quota). Le chiavi sono di piattaforma (`.env`/segreti del server), non per istanza.
- **Le regole**: le chiavi non finiscono nei log né nel prompt; l'estensione non porta comandi/flag
  che non ci servono (isolare i suoi tool).
- **Test**: provider finto per la ricerca (niente rete): l'estensione è caricata, i tool sono nella
  policy dell'agente, le chiavi sono lette senza stamparle; e la ricerca reale resta fuori dai test.

## Material

- `C:/Users/gabri/.pi/agent/npm/node_modules/pi-web-access/` — l'estensione (README, `package.json`:
  `pi.extensions: ["./dist"]`), il config di riferimento `C:/Users/gabri/.pi/agent/web-search.json`
  (`searxngBaseUrl`, `searchRouting`)
- `server/src/core/providers/pi/adapter.ts` — `DefaultResourceLoader`, `noExtensions: true`
- `server/src/core/pi/toolPolicy.ts` — `resolveAgentToolPolicy`
- `server/src/core/env.ts` (`.env`), `docker-compose.yml` (SearXNG sul mate)
- `.scratch/wayfinder/map-9-trasversali.md`

## Acceptance / Done when

- Un agente qualsiasi (es. il Curatore della Briefing) ha `web_search` e `fetch_content` e li usa;
  gli agenti esistenti non si rompono (se li hanno tutti, lo dice la policy).
- La config del server ordina SearXNG → Brave → Tavily → Exa; con due chiavi Brave la seconda si usa
  quando la prima è a secco; niente chiavi nei log.
- Il SearXNG del mate risponde; con SearXNG spento la ricerca ricade su Brave.
- `bun run typecheck && bun test` verdi.

## Risks

- `noExtensions` era un muro deliberato: caricare un'estensione porta con sé anche il suo prompt e i
  suoi comandi — verificare che non entrino nel system prompt né nelle superfici quello che non
  serve.
- Compatibilità estensione ↔ pi-coding-agent 1.8.0: pin e test di contratto; se l'estensione
  rompe, il ripiego è il tool del Core (https://pi.dev/packages/pi-web-access è la fonte).

## Resolution

Risolto il 2026-12-17 (slave pi, commit `9e069b1`; merge `af8d3d9` con incroci risolti su
`toolPolicy.ts`/`adapter.ts`/`bun.lock`): `pi-web-access` 0.48.x è dipendenza del server e si
carica in `DefaultResourceLoader` via `additionalExtensionPaths` (`noExtensions: true` resta il
muro: solo questa estensione); tool nella policy `WEB_ACCESS_TOOL_NAMES` (`web_search`,
`source_check`, `fetch_content`, `get_search_content`), attivi per gli agenti con workspace,
opt-out `policy.webAccess: false`; config `data/pi-home/web-search.json` seminata da `.env`
(`pi/webAccess.ts`): routing **SearXNG → Brave → Tavily → Exa**, pool di chiavi Tavily nativa,
relay di loopback per la rotazione delle chiavi Brave, `ssrf` come l'harness, comandi
dell'estensione spenti, chiavi mai in config/log/prompt; `docker-compose.yml` + `searxng/settings.yml`
e env `SEARXNG_BASE_URL`/`TAVILY_API_KEYS`/`BRAVE_API_KEYS`. Test con provider finto (estensione
caricata, tool in policy, chiavi non stampate). Resta da verificare dal vivo sul mate: SearXNG
acceso/spento → fallback Brave.
