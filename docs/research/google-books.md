# Google Books API: quote, italiano, copertine e ranking

Misurazione empirica anonima (senza API key) effettuata il **2026-12-09** per chiudere il ticket `007`.

> **Scoperta bloccante**: `https://www.googleapis.com/books/v1/volumes` senza API key fallisce alla **richiesta #1** con HTTP `429` (`quota_limit_value: "0"`). Le misure su catalogo, lingua, combinazioni e ranking sono quindi state raccolte sul catalogo reale Google Books tramite l'endpoint legacy Atom `https://books.google.com/books/feeds/volumes` (HTTP `200` anonimo) e il CDN copertine `https://books.google.com/books/content`.

---

## 1. Quote anonime e con API key

| Endpoint (senza `key`) | Richieste prima del 1° errore | HTTP | Tempo / Esito |
| --- | --- | --- | --- |
| `www.googleapis.com/books/v1/volumes` | **0** (errore alla #1) | `429` | 16 query IT/global (23 s, 316–956 ms) + 5 burst (`3122 ms`, 300–798 ms) + `volumes/zyTCAlFPjgYC` + `isbn:` + `User-Agent`: **23/23 = HTTP 429** |
| `books.google.com/books/feeds/volumes` | >20 (nessun errore su 20) | `200` | 20/20 HTTP `200` in `24937 ms` (~1,25 s/req), ma endpoint GData beta XML |

Corpo restituito da `v1/volumes` alla richiesta #1:
```json
{
  "error": {
    "code": 429,
    "status": "RESOURCE_EXHAUSTED",
    "message": "Quota exceeded for quota metric 'Queries' and limit 'Queries per day' of service 'books.googleapis.com' for consumer 'project_number:624717413613'.",
    "details": [{ "metadata": { "quota_limit": "defaultPerDayPerProject", "quota_limit_value": "0", "quota_unit": "1/d/{project}" } }]
  }
}
```
Con **API key** (doc Google Cloud / Books API): servizio gratuito con default **1.000 req/giorno** per progetto; per richieste di aumento quota Google può richiedere un Billing Account collegato pur restando nel tier gratuito entro i limiti approvati.

---

## 2. Ricerche in italiano (8 query reali)

Su `books/feeds/volumes`, `langRestrict=it` è ignorato (rimosso dal link `self`), `lr=lang_it` dà HTTP `400`, e `lr=it` restituisce `200` **senza filtrare** `lang=en` (es. *Solaris* `500` totali con e senza `lr=it`, *Dune* `488` vs `488`). La tabella riporta il **#1 di default** (rilevanza) su Google Books:

| Query (`q`) | #1 risultato (`volumeId`, titolo, autori, anno, `lang`) | Cover | ISBN-13 | Sinossi | Ed. IT? |
| --- | --- | --- | --- | --- | --- |
| `Il nome della rosa Eco` | `adkHAQAAIAAJ` · *Il nome della rosa*, Umberto Eco, 1980, `it` | Sì | No | No | Sì (#2 `5A_YDwAAQBAJ` 2020 completo) |
| `Le città invisibili Calvino` | `B4ZI4aU54aMC` · *Le città invisibili*, Italo Calvino, 2012, `it` | Sì | `9788852027345` | Sì | Sì (Mondadori) |
| `Solaris Lem` | `FTM6PgAACAAJ` · *Solaris*, Stanislaw Lem, 1982, **`en`** | No | `9788804218487` | No | Sì (Mondadori `8804`, mal taggata `en`; #2 Sellerio `F9_zDwAAQBAJ` `it`) |
| `Dune Herbert` | `T2qR0QEACAAJ` · *Frank Herbert's Dune Saga 6-Book Boxed Set*, 2020, `en` | Sì | `9798999245458` | Sì | **No** (0 IT in top-10; con `Fanucci OR Mondadori` → `irHPywEACAAJ` `it`) |
| `Sapiens Harari` | `JLsYEQAAQBAJ` · *Sapiens. Da animali a dèi*, Y. N. Harari, 2024, `it` | Sì | `9791221702132` | Sì | Sì (Bompiani) |
| `La coscienza di Zeno Svevo` | `KCPYWNxtDNcC` · *La coscienza di Zeno*, Italo Svevo, 2002, `it` | Sì | `9788807820830` | No | Sì (Feltrinelli) |
| `Norwegian Wood Murakami` | `kd1XlWVAIWQC` · *Norwegian Wood*, Haruki Murakami, 2011, `en` | Sì | `9781448103706` | Sì | **No** (#2 Einaudi `HU5O_l8XGyMC` `it`, *Norwegian Wood. Tokyo Blues*) |
| `L'amica geniale Ferrante` | `TOcoCwAAQBAJ` · *Storia di chi fugge e di chi resta*, E. Ferrante, 2013, `it` | Sì | `9788866324485` | Sì | Sì ma **Vol. 3** (#3 `m9woCwAAQBAJ` è Vol. 1) |

---

## 3. Copertine (`books.google.com/books/content`)

Verifiche con `curl -sI` e download (`zoom=1|2|3`) su 3+ volumi (`4KagDQAAQBAJ`, `F9_zDwAAQBAJ`, `wE8_DwAAQBAJ`, `iizEEAAAQBAJ`, `zyTCAlFPjgYC`):

- **Schema e redirect**: `HTTP/1.1 200 OK` sia su `http://` sia su `https://` (`Server: Ocean Content Server`); **0 redirect** (nessun `302` verso `http://`).
- **Cache-Control**: `private, max-age=86400` (24 h) per copertine reali; **`private, max-age=30`** per il placeholder.
- **Trappola placeholder (`wE8_DwAAQBAJ`)**: risponde `200 OK` ma serve un PNG `"image not available"` (`image/png`, `1.269 B` / `128×170` a `zoom=1`, `9.103 B` / `575×750` a `zoom=2|3`).
- **Risoluzione, peso, tipo e latenza percepita**:
  - `zoom=1`: `128×179` px · `image/jpeg` · `9.052 B` in `0,84 s` (`4KagDQAAQBAJ`) / `5.210 B` in `0,29 s` (`F9_zDwAAQBAJ`).
  - `zoom=2`: `300×420` px · `image/jpeg` · `21.427 B` in `0,72 s` (`4KagDQAAQBAJ`) / `300×417` · **`image/png`** · `71.773 B` in `0,69 s` (`F9_zDwAAQBAJ`).
  - `zoom=3`: `575×805` px · `image/jpeg` · `56.664 B` in `0,73 s` (`4KagDQAAQBAJ`) / `575×799` · **`image/png`** · `237.725 B` in `1,32 s` (`F9_zDwAAQBAJ`).
- **ToS/Licenza**: i Google APIs Terms vietano caching permanente autonomo oltre gli header HTTP (`max-age=86400`) e la rimozione di copyright/attribuzioni; per uso app personale servono comunque attribuzione «Google Books» e rispetto di eventuali rimozioni.

---

## 4. `printType=books`, combinazioni e ordinamento

- **`printType=books`**: per specifica Google Books v1 ammette solo `all | books | magazines` — **non esclude audiolibri né ebook**. Nel catalogo reale `LopXAwAAQBAJ` (*La coscienza di Zeno (Audio-eBook)*, `il Narratore`) ha `<dc:format>book</dc:format>` e passa indisturbato. Nella top-10 di `La coscienza di Zeno Svevo` compaiono **9 `externalId` diversi** dello stesso libro (8 edizioni testuali + 1 Audio-eBook); in `Il nome della rosa Eco` **4** edizioni del romanzo + **3** guide/analisi + altri titoli.
- **Combinazioni**:
  - `q` + `inauthor:` funziona e restringe drasticamente i risultati: `Il nome della rosa inauthor:Eco` (`146` vs `931`), `Dune inauthor:Herbert` (`132` vs `488`), `L'amica geniale inauthor:Ferrante` (`55` vs `284`, e porta Vol. 1 `m9woCwAAQBAJ` al **#1**).
  - Apostrofo: `L'amica geniale` (`586`) vs `amica geniale` (`589`), stesso `#1`.
  - Accenti: `Le città invisibili` (`625`, `#1` `QmftwAEACAAJ`) vs `Le citta invisibili` (`522`, `#1` `B4ZI4aU54aMC` ma emergono edizioni sgrammaticate).
  - Articoli iniziali: `Il nome della rosa` (`1646`) vs `nome della rosa` (`1526`), top-3 identico.
- **Ordinamento e ranking del transcript** (`cover +4, isbn13 +3, desc +2, year +1, authors +1`, max `11`):
  - L'ordine default Google è per **rilevanza** (es. *Il nome della rosa*: 1980, 2020, 2004, 1985, 2023...).
  - Applicato a mano sui top-10: `scoreCandidate` migliora *Il nome della rosa* (`5A_YDwAAQBAJ` `11` > `adkHAQAAIAAJ` `6`) e *Solaris* (`F9_zDwAAQBAJ` `11` > `FTM6PgAACAAJ` `5`), ma **fallisce per pareggi a `11` e assenza di match su titolo/lingua**: su *L'amica geniale* lascia Vol. 3 (`11`) e Vol. 2 (`11`) prima di Vol. 1 (`11`); su *Norwegian Wood* lascia Random House `en` (`11`) prima di Einaudi `it` (`11`); su *La coscienza di Zeno* scavalca Feltrinelli (`9`) con `E-text`/`Lebooks Editora`/`Audio-eBook` (`11`); su *Il nome della rosa* dà `11` anche alle guide/analisi di terzi.

---

## 5. Verdetto secco e raccomandazioni

- **Serve la API key?** **Sì, è obbligatoria** (requisito di deploy, non opzionale): senza `GOOGLE_BOOKS_API_KEY`, `v1/volumes` risponde `429` dalla richiesta #1 (`quota_limit_value: "0"`). In alternativa va previsto un provider secondario (es. Open Library) o l'endpoint legacy solo come emergenza non garantita.
- **La cache locale delle copertine è obbligatoria o è un miglioramento?** **È un miglioramento (non tecnicamente obbligatoria per scadenza URL, ma fortemente consigliata)** — gli URL HTTPS non scadono con `302` e rispondono in ~0,3–0,8 s con `max-age=86400`; tuttavia la cache locale protegge da throttling lato CDN, rende istantanea la libreria privata e permette di **scartare il placeholder PNG `max-age=30`** al commit HITL (rispettando `cache-control` / attribuzione).

**Raccomandazioni per `googleBooks.ts` e `hitlHandlers.ts`**:
1. **Errori API espliciti**: non trasformare `429`/`403` in `[]` (`if (!res.ok) return []`); propagare errore chiaro o fallback esplicito, e validare `GOOGLE_BOOKS_API_KEY` allo startup.
2. **Stadio 1/2**: mantenere `langRestrict=it` → fallback globale (anche per edizioni IT mal taggate `en` o assenti nei primi risultati come *Dune*); l'agente dovrebbe passare `author` esplicito così `inauthor:` riduce il rumore.
3. **Ranking rivisto**: aggiungere **+4 se `language === "it"`**, **+3 se titolo normalizzato ≈ query** (esatto o prefisso, batte *Vol. 3* e *Storia di...*), e **−5 per pattern non-libro / guide** (`Analisi del libro`, `Book Analysis`, `Quicklet`, `Audio-eBook`).
4. **Copertine e timeout**: usare `zoom=2` per avere `300 px` nitidi invece di `128 px` (conservando allowlist `image/jpeg | image/png | image/webp`, mai SVG); scartare risposte con `Cache-Control` `max-age <= 60` o `size < 2500 B` (placeholder `"image not available"`); timeout `5000 ms` su download copertina e `8000 ms` su ricerca API.

<details>
<summary>Comandi curl riproducibili usati</summary>

```bash
curl -i -sG "https://www.googleapis.com/books/v1/volumes" --data-urlencode "q=Il nome della rosa Eco" --data-urlencode "printType=books" --data-urlencode "maxResults=10" --data-urlencode "langRestrict=it"
curl -sG "https://books.google.com/books/feeds/volumes" --data-urlencode "q=Solaris Lem" --data-urlencode "lr=it" --data-urlencode "max-results=10"
curl -sG "https://books.google.com/books/feeds/volumes" --data-urlencode "q=L'amica geniale inauthor:Ferrante" --data-urlencode "max-results=5"
curl -sI "https://books.google.com/books/content?id=4KagDQAAQBAJ&printsec=frontcover&img=1&zoom=2"
curl -sI "https://books.google.com/books/content?id=wE8_DwAAQBAJ&printsec=frontcover&img=1&zoom=1"
```

</details>

REPORT: google-books — `www.googleapis.com/books/v1/volumes` anonimo restituisce HTTP 429 alla richiesta #1 (`quota_limit_value: "0"`): `GOOGLE_BOOKS_API_KEY` è obbligatoria al deploy, mentre il ranking `scoreCandidate` va corretto per lingua/titolo/riassunti e il download copertine deve filtrare i placeholder PNG `max-age=30`
