"""VideoId: letti da argparse o da un file, e validati una volta sola.

Perche' un file e non solo `--`: l'alfabeto di YouTube e `[A-Za-z0-9_-]`, quindi
circa il 6% dei videoId **inizia con un trattino** (`-cid1qHuy_U`). Per argparse
un id di quel tipo sembra un'opzione, e il comando muore con "unrecognized
arguments" senza aggiungere niente. Il separatore `--` risolve dalla riga di
comando, ma un agente non lo sa e non e l'unico modo: `--file` e la forma a
prova di trattino, e funziona anche in script e pipe.
"""

from __future__ import annotations

import re
from pathlib import Path

from .errors import EXIT_USAGE, YtmError

# Caratteri invisibili che possono appiccicarsi a un videoId letto da un file
# CRLF, da un CSV, dalla cronaca o dalla shell di qualcun altro: se restano
# dentro, l'id sembra giusto ma il server risponde 400 "Sorry, something went
# wrong" e non si capisce perche'.
_INVISIBLE = re.compile(r"[\s\ufeff\u200b\u200c\u200d\u00a0]")


def clean_id(value: object) -> str:
    """Un videoId pulito: niente CR, tab, spazi, BOM o caratteri a larghezza zero.

    Si applica a ogni id che entra dalla porta: file, CSV, cronaca, riga di
    comando. Il costo e nullo, il difetto che evita e silenzioso.
    """
    return _INVISIBLE.sub("", str(value or ""))


def read_ids_file(path: str) -> list[str]:
    """Un videoId per riga; le righe vuote e quelle che iniziano con # si saltano.

    `splitlines()` gia' gestisce il CRLF di Windows, ma si pulisce lo stesso:
    un terminatore misto o un file fatto a mano non deve poter iniettare un \r.
    """
    text = Path(path).read_text(encoding="utf-8-sig", errors="replace")
    out = []
    for line in text.splitlines():
        video_id = clean_id(line)
        if video_id and not video_id.startswith("#"):
            out.append(video_id)
    return out


def collect(inline: list[str] | None, file: str | None) -> list[str]:
    """Unione di positional e --file, deduplicata e con l'ordine del primo arrivo."""
    ids = [clean_id(v) for v in (inline or [])]
    if file:
        ids += read_ids_file(file)
    seen, unique = set(), []
    for video_id in ids:
        if video_id not in seen:
            seen.add(video_id)
            unique.append(video_id)
    if not unique:
        raise YtmError(
            "errore d'uso: servono videoId oppure --file PATH (un videoId per riga)", EXIT_USAGE
        )
    return unique


def is_valid(value: object) -> bool:
    """Undici caratteri, niente spazi.

    NON si scarta un id che inizia con `-`: e legittimo, e buttarlo fuori
    significa perdere una traccia senza dirlo.
    """
    video_id = clean_id(value)
    return len(video_id) == 11 and " " not in video_id


def partition(ids: list) -> tuple[list[str], list[str]]:
    """Divide in (validi, non validi) senza sollevare.

    Serve ai percorsi di scrittura: un id rotto non deve far fallire gli altri
    83 della stessa playlist. Ogni id non valido viene pero' scritto in cronaca
    con `ok: false`, quindi resta visibile e si puo' correggere e rilanciare.
    """
    good = [clean_id(v) for v in ids if is_valid(v)]
    bad = [clean_id(v) for v in ids if not is_valid(v)]
    return good, bad


def validate(ids: list[str]) -> list[str]:
    """Come `partition`, ma su errore solleva: va bene per cio' che l'utente ha
    digitato lui (positional o `--file`), dove fermarsi subito e' il comportamento
    giusto e il messaggio puo' nominare il colpevole."""
    cleaned = [clean_id(v) for v in ids]
    bad = [v for v in cleaned if not is_valid(v)]
    if bad:
        raise YtmError(
            f"errore d'uso: questi non sono videoId di YouTube (11 caratteri, niente spazi): "
            f"{', '.join(bad[:5])}",
            EXIT_USAGE,
        )
    return cleaned