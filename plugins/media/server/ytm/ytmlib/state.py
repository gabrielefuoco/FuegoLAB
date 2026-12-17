"""Lo stato: una cronaca append-only, non un riassunto.

`.data/state/migration.jsonl`, una riga per fatto, mai riscritta
(ticket `Idempotenza: come si riconosce una traccia già migrata`):

    {"t":"match",    "uri":..., "verdict":"matched|dubbio|introvabile", "reason":..., ...}
    {"t":"decision", "uri":..., "action":"accept|skip", "videoId":..., "by":"umano"}
    {"t":"write",    "uri":..., "op":"like", "videoId":..., "ok":true}

`match` e `write` sono fatti separati: una run interrotta riprende senza
ricercare nulla e le scritture si ritentano una per una. I negativi restano
scritti. La realta' (get_liked_songs) vince su questo file: e la memoria del
lavoro, non la verita' sull'account.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone

from . import config

MATCHED = "matched"
DUBBIO = "dubbio"
INTROVABILE = "introvabile"


def now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


class Chronicle:
    def __init__(self, path=None):
        self.path = path or config.STATE_PATH
        self.matches: dict[str, dict] = {}
        self.decisions: dict[str, dict] = {}
        self.writes: dict[str, list[dict]] = {}
        self.rows = 0
        self.truncated_last_line = False
        self._load()

    def _load(self) -> None:
        if not self.path.exists():
            return
        with self.path.open(encoding="utf-8") as handle:
            lines = handle.readlines()
        for index, line in enumerate(lines):
            line = line.strip()
            if not line:
                continue
            try:
                row = json.loads(line)
            except json.JSONDecodeError:
                # Una run interrotta puo aver lasciato mezza riga: e la firma
                # di un crash, non un danno. Si segnala e si va avanti.
                self.truncated_last_line = index == len(lines) - 1
                continue
            kind = row.get("t")
            uri = row.get("uri")
            if not uri:
                continue
            self.rows += 1
            if kind == "match":
                self.matches[uri] = row
            elif kind == "decision":
                self.decisions[uri] = row
            elif kind == "write":
                self.writes.setdefault(uri, []).append(row)

    # -- letture derivate -------------------------------------------------
    def match_row(self, uri: str) -> dict | None:
        return self.matches.get(uri)

    def decision(self, uri: str) -> dict | None:
        return self.decisions.get(uri)

    def written_ok(self, uri: str, op: str = "like", playlist: str | None = None) -> bool:
        """Una scrittura riuscita per questa identita'.

        Con `playlist` la chiave e (uri, destinazione): la stessa traccia puo
        essere stata aggiunta a una playlist e poi a un'altra, e la seconda
        importazione non e gia' fatta.
        """
        for row in self.writes.get(uri, []):
            if row.get("op") != op or not row.get("ok"):
                continue
            if playlist is None or row.get("playlist") == playlist:
                return True
        return False

    def pending(self) -> list[dict]:
        """Match non ancora decisi dall'umano: non si scrivono."""
        return [
            row
            for uri, row in self.matches.items()
            if row.get("verdict") != MATCHED and uri not in self.decisions
        ]

    def groups(self) -> dict[str, list[dict]]:
        """Pending raggruppati per motivo: il modo in cui li si rilegge."""
        out: dict[str, list[dict]] = {}
        for row in self.pending():
            out.setdefault(group_of(row), []).append(row)
        return out

    def counts(self) -> dict:
        by_verdict: dict[str, int] = {}
        for row in self.matches.values():
            by_verdict[row.get("verdict", "?")] = by_verdict.get(row.get("verdict", "?"), 0) + 1
        return {
            "rows": self.rows,
            "match": len(self.matches),
            "by_verdict": by_verdict,
            "decision": len(self.decisions),
            "write": sum(len(v) for v in self.writes.values()),
            "write_ok": sum(
                1 for rows in self.writes.values() for r in rows if r.get("ok") and r.get("op") == "like"
            ),
            "pending": len(self.pending()),
        }

    # -- scritture (append) ----------------------------------------------
    def append(self, row: dict) -> dict:
        row = dict(row)
        row.setdefault("at", now())
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.path.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(row, ensure_ascii=False) + "\n")
            handle.flush()
        uri = row.get("uri")
        if uri:
            kind = row.get("t")
            self.rows += 1
            if kind == "match":
                self.matches[uri] = row
            elif kind == "decision":
                self.decisions[uri] = row
            elif kind == "write":
                self.writes.setdefault(uri, []).append(row)
        return row

    def append_match(self, **row) -> dict:
        return self.append({"t": "match", **row})

    def append_decision(self, uri: str, action: str, video_id: str | None = None, **extra) -> dict:
        return self.append(
            {"t": "decision", "uri": uri, "action": action, "videoId": video_id, "by": "umano", **extra}
        )

    def append_write(self, uri: str, op: str, video_id: str, ok: bool, error: str | None = None, **extra):
        return self.append(
            {"t": "write", "uri": uri, "op": op, "videoId": video_id, "ok": ok, "error": error, **extra}
        )


# Motivi: insieme chiuso e piccolo (research 02 §6). Sono i gruppi su cui
# l'utente decide, e le voci del riepilogo di `migrate`.
GROUPS = {
    "DELTA_DURATA": "la durata del candidato non coincide (4-10s)",
    "EXPLICIT_MISMATCH": "esplicito diverso: versione pulita contro versione originale",
    "SUSPECT_KEYWORD": "il titolo contiene una versione (live, remix, cover, ...)",
    "TYPE_OMV": "e' un videoclip ufficiale, non un Art Track audio",
    "TYPE_UGC": "caricamento utente, non casa discografica",
    "TITLE_MISMATCH": "il titolo non coincide abbastanza",
    "DATI_INCOMPLETI": "la ricerca ha risposto in una forma senza artisti: da rivedere",
    "NO_CANDIDATE": "nessun candidato plausibile trovato",
}


def group_of(row: dict) -> str:
    if row.get("verdict") == INTROVABILE:
        return "NO_CANDIDATE"
    return row.get("reason") or "NO_CANDIDATE"