# 09 · Soglie di uscita da SQLite e confine del dialetto

Fonte: `docs/reviews/senior-2026-12-11/Q16-quando-e-come-uscire-da-sqlite.txt` §1 (segnali
misurabili) e §2.4 (regola pratica). Ticket: `.scratch/wayfinder/tickets/145-niente-sqlite-specifico.md`.

Questo documento esiste per due motivi, entrambi economici:

1. **«Quando serve Postgres» non deve restare una sensazione.** Le soglie sono numeri scritti, non
   opinioni: si leggono, si confrontano con le metriche e la decisione si prende da sola.
2. **Il passaggio deve restare economico.** Il costo vero di uscire da SQLite non è il motore, è il
   dialetto sparso: `tdb.sqlite.exec(...)` nei service, `PRAGMA` nelle rotte, `sqliteTable` fuori
   dagli schema. Da oggi quelle righe sono un errore di suite (§3, §4), non una preferenza.

Su un server personale con 1–5 utenti SQLite in WAL regge **anni**: qui non si anticipa Postgres,
si mettono i paletti per non peggiorare.

## 1 · Le soglie

Regola di decisione: **si migra a Postgres solo quando almeno due indicatori restano sopra la
soglia di guardia in modo sostenuto per più di una settimana.** Un picco isolato (un deploy, un
import di 5.000 alimenti) non conta e non si «aggiusta» con l'astrazione.

| Metrica | Zona sicura (SQLite WAL) | Soglia di guardia (prepara la migrazione) | Soglia di uscita (migra a Postgres) |
| ------- | ------------------------ | ---------------------------------------- | ----------------------------------- |
| Contesa in scrittura (`SQLITE_BUSY`) | 0 errori / giorno | > 5 errori `SQLITE_BUSY` / giorno nonostante `busy_timeout=5000` | > 1 % delle scritture in retry/errore, oppure p95 del lock wait > 150 ms |
| Latenza scrittura p95 | < 10 ms | 30–80 ms | > 100 ms costanti (auth + chat + log palestra che si contendono il singolo writer) |
| Dimensione `app.db` | < 1 GB | 2–5 GB (il `.backup` di `scripts/backup.sh` inizia a superare 15–30 s) | > 5–10 GB, oppure crescita > 500 MB/mese |
| Utenti concorrenti attivi | 1–10 | 15–30 (più stream SSE e scritture live contemporanee) | > 30 utenti attivi, o requisito di multi-istanza / replica HA |
| Durata migration all'avvio | < 1 s | 5–15 s (`HEALTHCHECK --start-period=45s` inizia a rischiare) | > 15 s (downtime percepibile su deploy o `ALTER TABLE` con rebuild bloccante) |

Le soglie **non sono scolpite**: si rivedono quando cambia l'uso reale (nuova app, import massivo,
più utenti), e si aggiorna questa tabella nello stesso commit in cui cambia il numero.

### Da dove arrivano i numeri

`GET /api/metrics` (ticket 138, *Metriche del Core*, non ancora implementato) è la fonte
canonica: un `MetricsRegistry` in memoria con snapshot JSON protetto. Perché questa tabella sia
verificabile, lo snapshot deve contenere almeno:

- contesa e latenza di scrittura: numero di errori/retry `SQLITE_BUSY` e distribuzione (p50/p95/max)
  della durata delle transazioni di scrittura, dalla stessa sorgente di misura delle altre latenze;
- dimensione del DB e crescita: lettura di `app.db` (+ WAL) al momento dello snapshot;
- utenti concorrenti: stream SSE attivi e `userId` distinti con attività nella finestra;
- durata dell'ultima migration applicata all'avvio.

I nomi esatti dei campi li fissa il ticket 138; qui è fissato **cosa** deve essere misurabile. Finché
l'endpoint non esiste, i numeri si leggono a mano:

```bash
# dimensione del DB (dentro il container: DB_PATH=/app/data/app.db)
docker compose exec fuegolab ls -l /app/data/app.db /app/data/app.db-wal

# contesa in scrittura nell'ultimo giorno (log JSON del Core, un errore per riga)
docker compose logs --since 24h fuegolab | grep -c SQLITE_BUSY

# utenti attivi nell'ultima ora (dalla tabella di piattaforma, via CLI sqlite3 sull'host)
sqlite3 /srv/fuegolab/data/app.db \
  "SELECT count(DISTINCT user_id) FROM chat_messages WHERE created_at > (unixepoch('now','-1 hour')*1000)"

# durata di una migration: tempo del comando, o delta fra i timestamp dei log di deploy
time docker compose run --rm fuegolab bun run db:migrate
```

La latenza di scrittura p95 **non** è misurabile a mano: è la metrica che giustifica da sola il
ticket 138. Fino ad allora vale la percezione dell'utente («le conferme HITL a volte si sentono
lente»), che però non fa scattare la migrazione: la decisione richiede due indicatori misurati.

## 2 · La regola

> **Mai specificità SQLite sparse fuori da `server/src/core/db/` e dalle migration.**

In pratica, nei service, nelle rotte, nei tool e nei motori di dominio:

- il DB si tocca **solo con Drizzle** (`db.select(...)`, `tx.insert(...)`, `sql\`...\``);
- l'handle grezzo (`CoreDatabase.sqlite`) non esce da `core/db/`: niente `db.sqlite.exec(...)`,
  `PRAGMA`, `new Database(...)`, `VACUUM INTO` nel codice applicativo;
- le tabelle si dichiarano in un `schema.ts` Drizzle (`core/db/schema.ts`, `plugins/*/server/schema.ts`),
  mai dentro un service;
- `tx` resta sincrono (`bun:sqlite`), quindi l'I/O sta in `plan` e `commit(tx, plan)` contiene solo
  query Drizzle: è questa separazione — non un'astrazione — a rendere meccanico il passaggio a
  `drizzle-orm/postgres-js` (aggiungere `await`, cambiare l'adapter).

Eccezioni ammesse per **natura** (non per comodità): FTS5 quando si superano ~5.000 alimenti/libri,
`PRAGMA` di configurazione della connessione, `VACUUM INTO` del backup pre-migration. Vivono tutte
dentro `core/db/`.

Il costo di una violazione non è stilistico: è la riga che al momento della migrazione va riscritta
a mano in un file che nessuno ricorda di aver toccato.

### 2.1 · La ricerca: interfaccia nel service, FTS5 sopra le 5.000 righe

Ticket 144. La ricerca è **un metodo del service**, non SQL sparso nei chiamanti:

| Interfaccia | Service | Chiamanti |
| ----------- | ------- | --------- |
| `list(userId, filters)` / `listSync(...)` | `plugins/books/server/booksService.ts` | rotte `/api/books`, tool `list_books` |
| `searchFoods(userId, params)` | `plugins/fitness/server/dietService.ts` (delega a `foodSources.searchFoods`) | rotta `/api/fitness/diet/foods`, tool `diet_search_foods` |

Il contratto è stabile: si passano query + filtri e si ricevono righe ordinate. Nessun chiamante
costruisce SQL né rifiltra in memoria. Cambiare motore significa riscrivere
`server/src/core/db/fts.ts` (SQLite) o il suo equivalente Postgres (`to_tsvector('italian', name)`
+ indice GIN), **senza toccare API, tool e UI**.

**Soglia misurata (5.000 righe in `foods`).** `shouldUseFts5()` è l'unico punto che decide;
sotto soglia il comportamento resta quello di sempre (`LIKE '%token%'`), con risultati equivalenti.
Sopra soglia si usa l'indice FTS5 (`foods_fts`, migration `0006_foods_fts.sql`).

Misure fatte con lo schema reale, alimenti sintetici sui nomi CREA, query `pom` (DB temporaneo,
Bun 1.4.5 / SQLite 3.54.1):

| righe in `foods` | `LIKE '%pom%'` | FTS5 `"pom"*` | piano `LIKE` | piano FTS5 |
| ---------------- | -------------- | ------------- | ------------ | ---------- |
| 1.000 (CREA oggi) | ~0,5 ms | ~0,5 ms | `SCAN foods USING COVERING INDEX idx_foods_name` | `SCAN foods_fts VIRTUAL TABLE` + `SEARCH foods USING INTEGER PRIMARY KEY` |
| 5.001 | ~2,8 ms | ~1,5 ms | idem (scan completo) | idem (indice) |
| 50.000 | ~23 ms | ~12 ms | idem | idem |

Il numero che conta non è il millisecondo: è che `LIKE '%token%'` è uno **scan completo** con una
`lower()` per riga (cresce lineare sul totale), mentre FTS5 interroga l'indice e cresce sul numero
di match. 5.000 è il punto in cui lo scan smette di essere trascurabile su un server personale:
CREA sta a ~900, quindi c'è margine 5x e nessuna fretta. `COUNT(*)` per la decisione costa 0,16 ms
a 5.000 righe e 0,84 ms a 50.000 (misurato): si può contare a ogni ricerca, senza cache da invalidare.

**Cosa fa FTS5, in pratica** (`server/drizzle/0006_foods_fts.sql` + `server/src/core/db/fts.ts`):

- tabella virtuale *external content* — nessuna copia dei dati:
  `CREATE VIRTUAL TABLE foods_fts USING fts5(name, category, content='foods', content_rowid='rowid')`,
  tokenizer `unicode61 remove_diacritics 2`, `prefix='2 3'`;
- tre trigger `AFTER INSERT/UPDATE/DELETE` su `foods` + backfill (`INSERT INTO foods_fts(foods_fts) VALUES('rebuild')`);
- la query è `bm25` (`ORDER BY rank`) → join su `foods` per rowid → id ordinati per pertinenza;
- la sintassi FTS5 scritta dall'utente non ha effetto: ogni token diventa una frase quotata con
  prefisso (`"pom"*`), quindi `AND`/`OR`/`NEAR`/`(` sono testo.

**Cosa cambia nei risultati (identici o migliori):**

| caso | prima (LIKE) | dopo (FTS5, sopra soglia) |
| ---- | ------------ | ------------------------- |
| prefisso (`pom`, `pomo`) | trovato | trovato (indice dei prefissi) |
| accenti (`caffe` vs `Caffè`) | **non** trovato | trovato in entrambe le direzioni |
| sottostringa interna (`ollo` → `Pollo`) | trovato | trovato: se l'indice restituisce meno del limite, il service completa con il `LIKE` |
| ordine dei risultati | `scoreLocalFoodMatch` | invariato: il punteggio del service resta il criterio finale, `bm25` decide i candidati |
| filtri (utente, categoria, preparazione, esclusi) | Drizzle | identici: si applicano alle righe, non all'indice |

Le due strade sono confrontate sullo stesso DB in `plugins/fitness/server/__tests__/foodSearchFts.test.ts`
(risultati identici; con più di 100 match il `LIKE` prendeva i primi 100 per rowid, FTS5 prende i 100
migliori per `bm25`: è il miglioramento documentato).

`booksService.list` resta **sotto soglia** (una libreria personale è nell'ordine delle centinaia di
righe): la ricerca continua a filtrare in memoria con la normalizzazione di sempre (accenti inclusi),
con risultati equivalenti. Quando i libri supereranno le 5.000 righe si riusa la stessa coppia
`shouldUseFts5` / `fts5RankedIds` con una `books_fts(title, authors)` e nessun chiamante cambia.

## 3 · La guardia automatica

`server/src/core/db/__tests__/sqliteBoundary.test.ts` scansiona `server/src`, `plugins/*/server` e
`shared/src` e **fallisce elencando tutte le violazioni** (`file:line`, pattern, riga di codice),
non solo la prima:

```bash
bun test server/src/core/db/__tests__/sqliteBoundary.test.ts   # da root del repo
```

Pattern cercati: `PRAGMA `, `from "bun:sqlite"`, `drizzle-orm/bun-sqlite` (+ `/migrator`),
`new Database(`, `sqliteTable(`, `.sqlite.exec(`, `VACUUM INTO`.

### Allowlist (per path, non per parola chiave)

| Path | Perché è un'eccezione legittima |
| ---- | ------------------------------- |
| `server/src/core/db/**` | È **il** posto dove si parla SQLite: `client.ts` (apertura + `PRAGMA journal_mode/foreign_keys/busy_timeout`), `migrate.ts`, `migrationGuard.ts` (`VACUUM INTO`, lettura `__drizzle_migrations`), `fts.ts` (FTS5: soglia, `MATCH`, ranking), `schema.ts` e `auth-schema.ts` (`sqliteTable`), le migration in `server/drizzle/`. |
| `plugins/*/server/schema.ts` | Schema Drizzle del dominio: `sqliteTable` qui è obbligatorio e il passaggio a Postgres tocca **solo** questi file (`sqlite-core` → `pg-core`). Tenerli fuori dal Core evita che il Core conosca i plugin. |
| `**/__tests__/**` | I test aprono DB temporanei (`:memory:` o `mkdtemp`), applicano migration e verificano i `PRAGMA`: usano `bun:sqlite` per costruire lo scenario, non per aggirare il livello dati. |
| `server/src/core/testing/**` | Harness condiviso dei test (`createTestDb`, `fakeApp`) che apre/configura DB temporanei una volta per tutte: stessa ragione dei test, ma riusata. |
| `scripts/**` | Script operativi fuori dal processo dell'app: `backup.sh` usa la CLI `sqlite3` (`.backup` + `PRAGMA integrity_check`) e `reset-workspace.sh` lavora sul filesystem. Non c'è Drizzle, non c'è app. |
| `sandbox/**`, `supervisor/**` | Processi separati (sandbox delle sessioni Pi, supervisor) che non condividono la connessione col Core: non hanno un `db` Drizzle da usare, e per definizione non devono averlo. |

**Non** in allowlist, verificato file per file: `plugins/*/server/seed/**`. I seed (`seedBase.ts`,
`seedCrea.ts`) usano solo Drizzle (`db.transaction`, `sql\`excluded.<col>\``) e non importano
`bun:sqlite`: non serve nessuna eccezione. Se un giorno servisse, si aggiunge **con la motivazione
scritta** accanto, non in silenzio — il test verifica che ogni voce dell'allowlist abbia un perché.

### Aggiungere un'eccezione

1. la specificità SQLite deve stare in `core/db/`: quasi sempre la risposta corretta è spostare il
   codice, non allargare l'allowlist;
2. se l'eccezione è di natura (nuovo harness di test, nuovo script operativo, nuovo processo
   separato), si aggiunge la voce **per path** in `ALLOWLIST` nel test, con una riga di `why` che
   spiega cosa rende quel path diverso;
3. mai eccezioni per parola chiave o per singola riga: la guardia non deve poter essere aggirata
   aggiungendo `// nolint`.

## 4 · Quando rivedere

- a ogni nuova app/plugin (nuovo `schema.ts`, nuovi volumi di dati);
- dopo un import massivo (CREA, USDA, OFF) che sposta la dimensione del DB;
- quando scatta **una** soglia di guardia: si annota la data qui sotto e si continua a misurare;
- alla seconda soglia sostenuta per più di una settimana: si apre il ticket di migrazione.

| Data | Metrica | Valore | Note |
| ---- | ------- | ------ | ---- |
| —    | —       | —      | nessuna soglia superata al 2026-12-11 |

## Riferimenti

- `docs/reviews/senior-2026-12-11/Q16-quando-e-come-uscire-da-sqlite.txt` — tabella originale e §2.4
- `docs/reviews/senior-2026-12-11/Q18-osservabilita-e-test-per-un-app-llm.txt` — `MetricsRegistry`
- `docs/spec/01-core-backend.md` — stack e albero del Core
- `docs/spec/06-deploy.md` — WAL, backup, migration pesanti e `--start-period`
- `.scratch/wayfinder/tickets/138-metriche-core.md` — `GET /api/metrics`, la fonte dei numeri
- `.scratch/wayfinder/tickets/145-niente-sqlite-specifico.md` — questo documento e la guardia
