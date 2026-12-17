"""Percorsi e ritmo delle chiamate. Unico posto dove si regola il pacing.

I percorsi si risolvono relativamente a questo file: la radice della skill e la
directory genitori di `bin/`. Nessun path assoluto, nessuna variabile d'ambiente:
chi clona la repo deve ottenere una skill che funziona ma e vuota (ticket
`Dati personali e repo`).
"""

from __future__ import annotations

import os
from pathlib import Path

BIN_DIR = Path(__file__).resolve().parent.parent  # .../youtube-music/bin
SKILL_DIR = BIN_DIR.parent  # radice della skill
DATA_DIR = Path(os.environ.get("YTM_DATA_DIR", SKILL_DIR / ".data"))  # dati personali: mai versionati

AUTH_PATH = DATA_DIR / "browser.json"
STATE_DIR = DATA_DIR / "state"
STATE_PATH = STATE_DIR / "migration.jsonl"
EXPORT_DIR = DATA_DIR / "export"
RUNS_DIR = DATA_DIR / "runs"

ORIGIN = "https://music.youtube.com"
DEBUG_PORT = 9222


def relative(path: Path) -> str:
    """Path mostrato all'utente: relativo alla skill, mai assoluto.

    Un path assoluto personale in un messaggio o in un report rende la skill
    non portabile e pubblica il nome dell'utente.
    """
    try:
        return str(Path(path).resolve().relative_to(SKILL_DIR)).replace("\\", "/")
    except ValueError:
        return str(path)

# --------------------------------------------------------------------------
# PACING — l'unico punto da toccare per cambiare il ritmo.
# Ticket `Limiti API e anti-bot`, chiuso: 280 brani = 280 search + ~252 rate_song.
# Numeri che vengono da li, non da una scelta di gusto.
#   lettura  (search, get_*):  ~3.2s medi  -> ~16 minuti per il dry-run
#   scrittura (rate_song, ...): ~3.0s medi  -> ~14 minuti per le scritture
# Il jitter NON e decorativo: una cadenza fissa (esattamente ogni 3000 ms) e
# una firma inconfondibile per un sistema anti-bot, quindi ogni pausa e un
# estrazione uniforme. Nessun `sleep(3)` secco da nessuna parte.
# Nessuna concorrenza: le chiamate parallele a InnerTube danno 429 immediati.
# --------------------------------------------------------------------------
# ATTENZIONE al ritmo delle LETTURE: la ricerca 11 stimo ~24-25 chiamate/minuto, ma su un
# flusso INTRECCIATO (una search + un rate_song per brano). Le nostre fasi sono separate:
# il dry-run fa SOLO ricerche, e a 1.0-1.5s viaggiava a ~40/min. Il 04/10/2026, al brano
# 101 di 280, il server ha resettato la connessione (ConnectionResetError). Il costo di
# essere lenti e qualche minuto in piu; il costo di essere veloci e un blocco di 12-24 ore.
PACING_READ_S = (2.8, 3.6)  # random.uniform(2.8, 3.6) fra due letture -> ~15-18/min
PACING_WRITE_S = (2.5, 3.5)  # random.uniform(2.5, 3.5) fra due scritture
BACKOFF_S = (5.0, 15.0, 45.0, 120.0)  # 429, 400 transitorio, 5xx, ReadTimeout
BACKOFF_JITTER = 0.5  # extra casuale: 0 -> +50% del valore del backoff
MAX_RETRIES = len(BACKOFF_S)  # 4 tentativi oltre il primo, poi la traccia e fallita
CIRCUIT_BREAKER_ERRORS = 3  # errori critici consecutivi = ferma tutto
COOLDOWN_SOFT_S = 60 * 60  # dopo un rate limit soft: 60 minuti
COOLDOWN_BLOCK_H = (12, 24)  # dopo un blocco d'account: 12-24 ore

# Batch di add_playlist_items: 50-100 e la fascia raccomandata (research 01),
# 100 e il massimo oltre il quale il payload inizia a fallire.
PLAYLIST_BATCH = 50

SEARCH_CANDIDATES = 5  # research 02: una sola search per traccia, limit=5