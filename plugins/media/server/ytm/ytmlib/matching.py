"""CSV di Exportify -> candidati YouTube Music -> verdetto.

Cinque cancelli (research 02 §5.2): artista primario, delta durata, parole
vietate, videoType ATV, flag explicit. Niente ISRC: su YouTube Music non e ne
cercabile ne restituito, e la ricerca su una stringa ISRC restituisce brani
senza relazione. Le tracce non passate NON entrano da sole: finiscono in un
gruppo di motivo e aspettano una decisione umana.

Regola aggiornata: un suffisso di remaster e rumore, non una versione diversa.
`(Remastered 2006)`, `- Remastered`, `(Remastered 2011)` vengono tolti prima
del confronto: la registrazione e la stessa, quindi il verdetto resta
`matched` e non finisce in revisione. Il resto delle parole (live, remix,
cover, ...) resta sospetto perche cambia davvero la registrazione.
"""

from __future__ import annotations

import csv
import re
import unicodedata
from pathlib import Path

from . import config
from .ids import clean_id
from .state import DUBBIO, INTROVABILE, MATCHED

ATV = "MUSIC_VIDEO_TYPE_ATV"

# Parole che indicano una registrazione diversa. 'remastered' NON e qui: viene
# normalizzato via via (vedi strip_version_noise).
FORBIDDEN = {
    "live",
    "acoustic",
    "cover",
    "karaoke",
    "instrumental",
    "slowed",
    "nightcore",
    "reverb",
    "bassboost",
    "sped",
    "bootleg",
    "demo",
    "concert",
    "unplugged",
    "remix",
    "remixed",
    "mashup",
    "tribute",
    "session",
    "rehearsal",
    "edit",
}

PHRASE_FORBIDDEN = ("radio edit", "radio version", "single version", "album version")

# Un remaster e' rumore, non una versione: si toglie PRIMA di confrontare i
# titoli. Le forme che si vedono davvero nei CSV di Exportify:
#   "Song 2 - Remaster" | "- Remastered" | "- 2015 Remaster" |
#   "- 2011 Remastered Version" | "(Remastered 2006)" | "(2011 Remaster)"
# quindi l'anno puo stare davanti o dietro la parola, e puo stare dentro
# parentesi o dopo un trattino.
_VERSION_WORD = r"remaster(?:ed)?"
REMASTER_BRACKET = re.compile(
    r"[\(\[]\s*(?:\d{4}\s*)?" + _VERSION_WORD + r"\b[^)\]]*[\)\]]", re.IGNORECASE
)
# Un "segmento di versione": l'anno (se c'e') seguito dalla parola. Anche in
# coda al titolo senza trattino: "Life on Mars? Remastered".
VERSION_SEGMENT = re.compile(r"^(?:\d{4}\s+)?" + _VERSION_WORD + r"\b", re.IGNORECASE)
VERSION_TAIL = re.compile(
    r"\s+(?:\d{4}\s+)?" + _VERSION_WORD + r"(?:\s+version)?\s*$", re.IGNORECASE
)
# Il feat non e' parte del titolo: su YouTube finisce nella lista degli artisti,
# non nel nome della traccia. Senza questo, "Sadico (feat. Mezzosangue)" non
# somiglia abbastanza a "Sadico" e una traccia con ΔT 0s finisce fra le
# introvabili. Il gruppo si toglie OVUNQUE sia, non solo in coda: in
# "MARYLEAN (feat. Marracash) - prod. Low Kidd" sta in mezzo, e toglierlo solo
# dalla coda creerebbe una sproporzione fra i due lati del confronto.
FEATURE_GROUP = re.compile(
    r"\s*[\(\[]\s*(?:feat|ft|featuring|con)\.?\s+[^\)\]]*[\)\]]", re.IGNORECASE
)
FEATURE_TAIL = re.compile(r"\s*[-–—]\s*(?:feat|ft|featuring)\.?\s+.+$", re.IGNORECASE)
DASH_SEP = re.compile(r"\s*[-–—]\s*")
PAREN_NOISE = re.compile(r"\s*[\(\[]\s*(official\s+)?(music\s+)?video\s*[\)\]]", re.IGNORECASE)

# Oltre questo scarto di durata non e un dubbio sul candidato: e un'altra
# registrazione (research 02, §2.1: 6-15s sospetto, >15s versione diversa).
DELTA_DIFFERENT_RECORDING = 15
# Soglia di sovrapposizione del titolo: sotto questa, non e lo stesso brano.
TITLE_MATCH_RATIO = 0.8


def deaccent(text: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKD", text) if not unicodedata.combining(c))


def normalize(text: str) -> str:
    text = deaccent((text or "").lower())
    text = re.sub(r"[^a-z0-9]+", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def tokens(text: str) -> set[str]:
    return {t for t in normalize(text).split() if t}


def strip_version_noise(title: str) -> str:
    """Tira via i suffissi che non cambiano la registrazione.

    Un remaster e' rumore: la registrazione e la stessa, quindi il titolo va
    confrontato pulito. Copre le forme che si vedono davvero nei CSV di Spotify
    (anno prima o dopo la parola, dentro parentesi o dopo un trattino) e lascia
    stare tutto il resto: "Song - Live" resta "Song - Live", e "Live" continua
    a essere un candidato sospetto.
    """
    cleaned = FEATURE_GROUP.sub(" ", title or "")
    cleaned = FEATURE_TAIL.sub("", cleaned)
    cleaned = REMASTER_BRACKET.sub(" ", cleaned)
    cleaned = PAREN_NOISE.sub(" ", cleaned)
    # Segmenti separati da un trattino: si butta via solo quelli che parlano di
    # remaster, e si tengono gli altri anche se stanno in coda ("Song - Live").
    segments = [s for s in DASH_SEP.split(cleaned) if not VERSION_SEGMENT.match(s.strip())]
    cleaned = " - ".join(segments) if len(segments) > 1 else (segments[0] if segments else "")
    # Ultimo caso: nessun trattino, ma il titolo finisce con la parola.
    cleaned = VERSION_TAIL.sub("", cleaned)
    # Resta solo la parentesi di una versione rimossa a meta': non lasciare
    # spazzatura nel titolo (finirebbe anche nella query di ricerca).
    cleaned = re.sub(r"[\(\[]\s*$", "", cleaned)
    return re.sub(r"\s+", " ", cleaned).strip(" -–—")


def primary_artist(raw: str) -> str:
    """Exportify separa gli artisti con ';'. Con la ',' non si puo: esistono
    nomi che la contengono ('Tyler, The Creator')."""
    return (raw or "").split(";")[0].strip()


def title_overlap(candidate_title: str, spotify_title: str) -> float:
    left = tokens(strip_version_noise(candidate_title))
    right = tokens(strip_version_noise(spotify_title))
    if not right:
        return 0.0
    return len(left & right) / len(right)


def suspect_words(candidate_title: str, spotify_title: str) -> list[str]:
    hay = normalize(candidate_title)
    allowed = tokens(strip_version_noise(spotify_title))
    found = sorted(t for t in tokens(candidate_title) if t in FORBIDDEN and t not in allowed)
    found += [p for p in PHRASE_FORBIDDEN if p in hay and p.split()[0] not in allowed]
    return sorted(set(found))


def read_csv(path: Path) -> list[dict]:
    """Parsing dei CSV Exportify. Colonne usate: le 8 che servono al matching."""
    with Path(path).open(encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        rows = []
        for raw in reader:
            uri = (raw.get("Track URI") or "").strip()
            if not uri:
                continue
            try:
                dur_ms = int(raw.get("Duration (ms)") or 0)
            except ValueError:
                dur_ms = 0
            rows.append(
                {
                    "uri": uri,
                    "isrc": (raw.get("ISRC") or "").strip(),
                    "title": (raw.get("Track Name") or "").strip(),
                    "album": (raw.get("Album Name") or "").strip(),
                    "artist": primary_artist(raw.get("Artist Name(s)")),
                    "artists_raw": (raw.get("Artist Name(s)") or "").strip(),
                    "dur_ms": dur_ms,
                    "explicit": (raw.get("Explicit") or "").strip().upper() == "TRUE",
                    "added_at": (raw.get("Added At") or "").strip(),
                }
            )
    return rows


def query_for(row: dict) -> str:
    """Una sola ricerca per traccia: il titolo ripulito piu l'artista primario."""
    clean = strip_version_noise(row["title"])
    return f"{clean} {row['artist']}".strip()


def candidate_view(raw: dict, spotify_seconds: int) -> dict:
    dur = raw.get("duration_seconds")
    artists = [a.get("name", "") for a in raw.get("artists") or []]
    return {
        # Ripulito subito: un videoId con un carattere di troppo in cronaca
        # finirebbe dritto in una richiesta di scrittura, e il 400 del server
        # non dice niente.
        "videoId": clean_id(raw.get("videoId")),
        "title": raw.get("title"),
        "artists": ", ".join(artists),
        # Gli artisti come lista, non solo la stringa per il report: una riga
        # salvata deve poter essere ri-giudicata, altrimenti il verdetto muore
        # con il campo che lo spiegava.
        "artist_names": artists,
        "album": (raw.get("album") or {}).get("name"),
        "duration": raw.get("duration"),
        "dur_s": dur,
        "delta_s": (abs(spotify_seconds - dur) if isinstance(dur, int) else None),
        "videoType": raw.get("videoType"),
        "isExplicit": bool(raw.get("isExplicit")),
    }


def artist_key(name: str) -> str:
    """Chiave artista per il confronto, senza l'articolo iniziale.

    "The Goo Goo Dolls" su Spotify e "Goo Goo Dolls" su YouTube: stesso gruppo.
    Si toglie `the ` da ENTRAMBI i lati, e basta: nessun contenimento generico,
    altrimenti passerebbero anche le cover ("Goo Goo Dolls Tribute").
    """
    key = normalize(name)
    return re.sub(r"^the\s+", "", key) or key


def _artists_ok(row: dict, raw: dict) -> bool | None:
    """Tre risposte, non due.

    True  = l'artista primario c'e' fra quelli del candidato;
    False = c'e' e NON e' quello (cover, karaoke, altro brano);
    None  = il candidato NON ha dati artista: non si puo' concludere niente.

    Il terzo caso esiste perche' ytmusicapi, quando YouTube risponde con una
    forma diversa dell'item di ricerca, restituisce il videoId con
    `artists: []` e `videoType: None` (parsers/search.py: il videoType e una
    lookup opzionale). Titolo e durata continuano a parsare: si ottiene un
    candidato con ΔT 0 e nessun artista. Leggere "nessun artista" come
    "artista sbagliato" bocciava il candidato perfetto e faceva finire la
    traccia fra le introvabili, per sempre: il negativo resta scritto.
    """
    names = [artist_key(a.get("name", "")) for a in raw.get("artists") or []]
    names = [n for n in names if n]
    if not names:
        return None
    if artist_key(row["artist"]) not in names:
        return False
    # artisti secondari accettati, ma il primario deve essere li': niente
    # cover di Boyce Avenue al posto di Post Malone.
    return (raw.get("artists") or [{}])[0].get("name") is not None


def evaluate(row: dict, results: list[dict]) -> dict:
    """Applica i cinque cancelli e restituisce verdetto, motivo e suggerimento."""
    spotify_seconds = round(row["dur_ms"] / 1000)

    views: list[dict] = []
    for raw in results:
        view = candidate_view(raw, spotify_seconds)
        reason = None
        delta = view["delta_s"]
        overlap = title_overlap(raw.get("title", ""), row["title"])
        # 5s di tolleranza solo se anche l'album coincide (research 02)
        album_same = normalize(row["album"]) == normalize((raw.get("album") or {}).get("name", ""))
        budget = 5 if album_same else 3
        artists = _artists_ok(row, raw)

        # "identita'" del candidato: stesso artista E stesso titolo. E la
        # domanda giusta per decidere se un ΔT che non torna e un dubbio da
        # vedere o un brano che proprio non c'e. La durata NON parte da qui:
        # un ΔT di 31s su Pink Floyd resta una traccia da rivedere, non un
        # "introvabile" che sparisce senza che nessuno la veda.
        view["identity"] = artists is True and overlap >= TITLE_MATCH_RATIO

        if artists is None:
            # Dati mancanti: non e' un rifiuto, e' una risposta che non
            # sappiamo leggere. Va detto per nome.
            reason = "DATI_INCOMPLETI"
        elif artists is False:
            reason = "ARTISTA"
        elif delta is None:
            reason = "DELTA_DURATA"
        elif suspect_words(raw.get("title", ""), row["title"]):
            reason = "SUSPECT_KEYWORD"
        elif raw.get("videoType") != ATV:
            reason = "TYPE_OMV" if raw.get("videoType") == "MUSIC_VIDEO_TYPE_OMV" else "TYPE_UGC"
        elif bool(raw.get("isExplicit")) != row["explicit"]:
            reason = "EXPLICIT_MISMATCH"
        elif overlap < TITLE_MATCH_RATIO:
            reason = "TITLE_MISMATCH"
        elif delta > budget:
            reason = "DELTA_DURATA"
        view["reason"] = reason
        views.append(view)

    accepted = [v for v in views if not v["reason"]]
    if accepted:
        best = min(accepted, key=lambda v: (v["delta_s"] if v["delta_s"] is not None else 999))
        return _result(MATCHED, None, views, best, views.index(best) + 1)

    survivors = [v for v in views if v.get("identity")]
    if survivors:
        best = min(survivors, key=lambda v: (v["delta_s"] if v["delta_s"] is not None else 999))
        index = views.index(best) + 1
        return _result(DUBBIO, best["reason"], views, best, index)

    # Se almeno un candidato aveva il titolo giusto ma dati artistici mancanti,
    # non si puo' dichiarare la traccia introvabile: si manda in revisione
    # dicendo perche'. Il confronto ripetuto (vedi `_do_match`) capita a
    # rifare la ricerca quando si arriva qui.
    incomplete = [v for v in views if v["reason"] == "DATI_INCOMPLETI" and v["delta_s"] is not None]
    if incomplete:
        best = min(incomplete, key=lambda v: v["delta_s"])
        index = views.index(best) + 1
        return _result(DUBBIO, "DATI_INCOMPLETI", views, best, index)

    # Nessun candidato e' la stessa canzone: qui "introvabile" e letterale.
    return _result(INTROVABILE, "NO_CANDIDATE", views, None, None)


def inconclusive(outcome: dict) -> bool:
    """Il verdetto dipende da dati che la ricerca non ha restituito.

    In questo caso il verdetto non e' una prova: vale la pena rifare la
    ricerca una volta sola prima di scrivere il negativo in cronaca.
    """
    return outcome["verdict"] == DUBBIO and outcome["reason"] == "DATI_INCOMPLETI"


def _result(verdict: str, reason: str | None, views: list[dict], best: dict | None, index: int | None):
    """Il suggerimento del sistema e una delle tre cose che l'utente puo accettare:
    prendere il candidato N, oppure saltare la traccia. `skip` non e 'accetto il
    candidato 1': e una terza risposta.

    Con uno scarto di durazione sopra i 15 secondi il candidato e un'altra
    registrazione, non un dubbio: il sistema suggerisce di saltare, ma il
    verdetto resta `dubbio` e la traccia va in revisione come tutte le altre.
    """
    if best is None:
        suggestion = {"action": "skip", "why": "nessun candidato supera i cancelli"}
    elif best.get("delta_s") is None or best["delta_s"] > DELTA_DIFFERENT_RECORDING:
        suggestion = {
            "action": "skip",
            "why": f"scarto di durata di {best.get('delta_s')}s: e' un'altra registrazione",
            "candidato": index,
        }
    else:
        suggestion = {"action": "accept", "index": index, "videoId": best["videoId"]}
    return {
        "verdict": verdict,
        "reason": reason,
        "candidates": views,
        "best": best,
        "best_index": index,
        "suggestion": suggestion,
    }


def match_row(src: str, row: dict, outcome: dict, tried: list[str]) -> dict:
    best = outcome["best"]
    return {
        "t": "match",
        "src": src,
        "uri": row["uri"],
        "isrc": row["isrc"],
        "title": row["title"],
        "artist": row["artist"],
        "album": row["album"],
        "dur_ms": row["dur_ms"],
        "explicit": row["explicit"],
        "verdict": outcome["verdict"],
        "reason": outcome["reason"],
        "suggestion": outcome["suggestion"],
        "videoId": best["videoId"] if best else None,
        "yt_title": best["title"] if best else None,
        "yt_dur": best["dur_s"] if best else None,
        "delta_s": best["delta_s"] if best else None,
        "rule": outcome["reason"] or "ATV+durata+esplicito",
        "candidates": outcome["candidates"][: config.SEARCH_CANDIDATES],
        "tried": tried,
        "status": "pending",
    }