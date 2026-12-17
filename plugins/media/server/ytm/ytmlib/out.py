"""Output. Tutto ASCII, sempre.

PERCHE' ASCII: su una console Windows cp1252 `print("\u26a0\ufe0f ...")` solleva
UnicodeEncodeError. Se quel print sta dentro un try/except che copre la chiamata
API, l'errore viene scambiato per un errore di YouTube Music: falso positivo,
provato sul campo mentre si costruiva la sessione (ticket `Sessione: dagli
header di Brave`). La regola e semplice: nessun carattere non-ASCII raggiunge
la console, e i titoli dei brani (che hanno accenti, emoji e virgolette
curvie) passano sempre da `ascii_safe()`.

`json.dumps(..., ensure_ascii=True)` fa la stessa cosa per il canale --json.
"""

from __future__ import annotations

import json
import sys


def ascii_safe(value: object) -> str:
    """Rende una stringa ASCII-safe senza perdere le lettere italiane.

    Non e una translitterazione: accenti e punteggiatura diventano '?', il
    resto resta leggibile. Meglio un '?' che un crash con lo stack trace.
    """
    if value is None:
        return ""
    text = value if isinstance(value, str) else str(value)
    text = text.replace("\u2018", "'").replace("\u2019", "'")
    text = text.replace("\u201c", '"').replace("\u201d", '"')
    text = text.replace("\u2013", "-").replace("\u2014", "-").replace("\u2026", "...")
    text = text.replace("\u00a0", " ").replace("\ufe0f", "").replace("\u200d", "")
    return text.encode("ascii", "replace").decode("ascii")


def out(line: object = "") -> None:
    print(ascii_safe(line))


def err(line: object = "") -> None:
    print(ascii_safe(line), file=sys.stderr)


def title(text: str) -> None:
    out()
    out(text)
    out("-" * len(ascii_safe(text)))


def table(rows: list[list[str]], headers: list[str] | None = None, gap: str = "  ") -> None:
    """Stampa una tabella allineata. Tutte le celle passano per ascii_safe."""
    cells = [[ascii_safe(c) for c in row] for row in rows]
    if headers:
        cells.insert(0, [ascii_safe(h) for h in headers])
    if not cells:
        return
    width = max(len(r) for r in cells)
    for row in cells:
        row.extend([""] * (width - len(row)))
    sizes = [max(len(row[i]) for row in cells) for i in range(width)]
    for index, row in enumerate(cells):
        line = gap.join(cell.ljust(sizes[i]) for i, cell in enumerate(row)).rstrip()
        out(line)
        if headers and index == 0:
            out(gap.join("-" * sizes[i] for i in range(width)).rstrip())


def kv(key: str, value: object) -> None:
    out(f"{ascii_safe(key)}: {ascii_safe(value)}")


def emit_json(payload: object) -> None:
    """JSON per l'agente. ensure_ascii=True: anche lui su console ASCII."""
    print(json.dumps(payload, indent=2, ensure_ascii=True, default=str))