"""Il client: costruisce YTMusic, rispetta il pacing, classifica i fallimenti.

Quattro firme di guasto da non confondere (ticket `Limiti API e anti-bot`, §5):

| cosa succede | firma | cosa facciamo |
|---|---|---|
| sessione morta in lettura | HTTP 200 da ospite: `yt_li = 0` (+ KeyError del parser, "Sign in" dentro) | stop, esci 1, `ytm auth` |
| sessione morta in scrittura | HTTP 401 "You must be signed in..." | stop, esci 1, `ytm auth` |
| rate limit / burst | HTTP 429 `RATE_LIMIT_EXCEEDED`, oppure 400 improvviso | backoff 5/15/45/120s, poi traccia fallita |
| challenge bot | `YTMusicGatedError`, oppure HTML dove ci si aspetta JSON | stop immediato, 12-24 ore |

Un `KeyError` con `yt_li = 1` NON e nessuna delle quattro: e un brano non
leggibile o un bug del parser. Si registra, si scrive la riga di stato, si va
avanti. Fermarsi per un brano rimosso e insistere su un blocco sono i due modi
di sbagliare.

Il ritmo e in config.py e da li' arriva dal ticket di ricerca. Nessuna
concorrenza: le chiamate parallele a InnerTube danno 429 immediati.
"""

from __future__ import annotations

import json
import random
import re
import time

from . import config, out
from .errors import (
    COOLDOWN_SOFT_HINT,
    DEAD_SESSION_HINT,
    EXIT_GATED,
    EXIT_SESSION,
    EXIT_USAGE,
    GATED_HINT,
    YtmError,
    cooldown_hint,
    safe_error,
)

_YT_LI = re.compile(r'"key":\s*"yt_li"\s*,\s*"value":\s*"?(\d+)"?')
_SIGN_IN = re.compile(r"signInEndpoint|Sign in to listen|\"Sign in\"")

RATE_MARKERS = ("429", "RESOURCE_EXHAUSTED", "RATE_LIMIT", "too many playlists", "unusual traffic")
BURST_MARKER = re.compile(r"HTTP 40[01]\b")
TRANSIENT_MARKERS = ("HTTP 500", "HTTP 502", "HTTP 503", "HTTP 504", "Read timed out", "Connection aborted")


class CircuitOpen(YtmError):
    """Ferma tutto: tre errori critici consecutivi. Non si insiste."""


class Ytm:
    """Wrapper sottile: costruisce la libreria, pausa fra le chiamate, classifica."""

    def __init__(self, auth_path=None, pacing: bool = True):
        self.auth_path = auth_path or config.AUTH_PATH
        self.pacing = pacing
        self._yt = None
        self._calls = 0
        self._consecutive_errors = 0
        self.calls_made = 0

    # -- costruzione ------------------------------------------------------
    def yt(self):
        if self._yt is not None:
            return self._yt
        if not self.auth_path.exists():
            raise YtmError(
                f"manca il file di sessione: {config.relative(self.auth_path)}\n"
                "  crea la sessione con: ytm auth  (oppure ytm auth --manual)",
                EXIT_SESSION,
            )
        try:
            from ytmusicapi import YTMusic
        except ImportError as exc:  # pragma: no cover - dipendenza dichiarata
            raise YtmError(
                f"ytmusicapi non installato ({exc}).\n"
                "  esegui lo script con: uv run bin/ytm.py ... (le dipendenze sono\n"
                "  dichiarate in-testata, PEP 723: nessuna installazione globale)",
                EXIT_USAGE,
            ) from exc
        try:
            self._yt = YTMusic(str(self.auth_path))
        except Exception as exc:
            raise self.classify(exc, phase="costruzione") from exc
        return self._yt

    # -- pacing -----------------------------------------------------------
    def pace(self, kind: str = "read") -> None:
        """Pausa fra due chiamate consecutive; nessuna prima della prima.

        Letture 1.0-1.5s, scritture 2.5-3.5s, entrambe con jitter. La pausa
        "dopo" una chiamata e la stessa cosa di quella "prima" della successiva:
        quello che conta e l'intervallo fra due richieste, e qui non ne resta
        nessuno a secco.
        """
        if not self.pacing or self._calls == 0:
            return
        low, high = config.PACING_WRITE_S if kind == "write" else config.PACING_READ_S
        time.sleep(random.uniform(low, high))

    # -- chiamate ---------------------------------------------------------
    def call(self, name: str, *args, kind: str = "read", idempotent: bool = False, **kwargs):
        """Chiama un metodo di YTMusic attraverso il pacing.

        `idempotent=True` autorizza il retry automatico su errore transitorio:
        lo e per le letture e per i like/unlike, che rifatti danno lo stesso
        risultato. Non lo e per creare o modificare playlist: ritentare a freddo
        puo creare due playlist o raddoppiare una traccia.
        """
        last: YtmError | None = None
        for attempt in range(config.MAX_RETRIES + 1):
            self.pace(kind)
            self._calls += 1
            self.calls_made += 1
            try:
                result = getattr(self.yt(), name)(*args, **kwargs)
            except Exception as exc:
                err = self.classify(exc, phase=name, transient_retry=idempotent)
                if err.soft:  # brano, non sessione: si registra e si va avanti
                    self._consecutive_errors += 1
                    raise err from exc
                last = err
                # Solo gli errori "critici" contano per il circuit breaker. Una
                # richiesta rifiutata perche' e' malformata non e' un blocco:
                # contarla produrrebbe uno stop con "riprendi fra 60 minuti" su
                # un problema che un minuto non lo risolve.
                critical = err.retryable or err.code in (EXIT_GATED, EXIT_SESSION)
                if critical:
                    self._consecutive_errors += 1
                    if self._consecutive_errors >= config.CIRCUIT_BREAKER_ERRORS:
                        raise CircuitOpen(
                            f"circuit breaker: {self._consecutive_errors} errori critici consecutivi. "
                            f"Ultimo: {err.message}",
                            EXIT_GATED,
                            COOLDOWN_SOFT_HINT
                            if "rate limit" in err.message.lower()
                            else cooldown_hint(hours=config.COOLDOWN_BLOCK_H),
                        ) from exc
                if not err.retryable or not idempotent or attempt >= config.MAX_RETRIES:
                    break
                base = config.BACKOFF_S[attempt]
                wait = base + random.uniform(0, base * config.BACKOFF_JITTER)
                out.err(
                    f"[{name}] {err.message}\n"
                    f"   riprovo fra {wait:.0f}s (tentativo {attempt + 2}/{config.MAX_RETRIES + 1})"
                )
                time.sleep(wait)
                continue
            self._consecutive_errors = 0
            return result
        raise last if last else YtmError(f"{name}: fallimento sconosciuto", EXIT_GATED, GATED_HINT)

    # -- diagnostica ------------------------------------------------------
    def probe(self) -> dict:
        """Che cosa dice il server, guardando la risposta grezza.

        Costa una richiesta sola e non passa da nessun parser: e l'unico modo
        onesto di distinguere "sessione morta" da "bug del parser". Sono due
        firme diverse e vanno lette entrambe: `yt_li = 0` con HTTP 200 (pagina
        da ospite) e HTTP 401 (cookie non accettati).
        """
        report = {"yt_li": None, "sign_in": False, "reachable": False, "http": None, "note": ""}
        try:
            raw = self.yt()._send_request("account/account_menu", {})
            report["reachable"] = True
        except Exception as exc:
            match = re.search(r"HTTP (\d{3})", str(exc))
            if match:
                report["http"] = int(match.group(1))
            report["note"] = safe_error(exc, 160)
            return report
        blob = json.dumps(raw, default=str)
        found = _YT_LI.findall(blob)
        report["yt_li"] = found[0] if found else None
        report["sign_in"] = bool(_SIGN_IN.search(blob))
        return report

    def is_dead(self, probe: dict | None = None) -> bool:
        probe = probe if probe is not None else self.probe()
        return (
            probe.get("yt_li") == "0"
            or probe.get("http") == 401
            or bool(probe.get("sign_in"))
        )

    # -- classificazione --------------------------------------------------
    def classify(self, exc: BaseException, phase: str = "", transient_retry: bool = False) -> YtmError:
        from ytmusicapi.exceptions import YTMusicGatedError, YTMusicServerError, YTMusicUserError

        text = safe_error(exc, 240)
        name = type(exc).__name__
        where = phase or "la chiamata"

        # --- challenge bot: stop immediato, 12-24 ore --------------------
        if isinstance(exc, YTMusicGatedError):
            return YtmError(
                f"richiesta bloccata dal controllo anti-bot durante {where}: {text}",
                EXIT_GATED,
                cooldown_hint(hours=config.COOLDOWN_BLOCK_H),
            )

        # --- costruzione: cookie incompleto, o non e un file di sessione --
        if isinstance(exc, YTMusicUserError):
            if "__Secure-3PAPISID" in str(exc):
                return YtmError(
                    "cookie senza __Secure-3PAPISID: il file di sessione e incompleto. " f"({text})",
                    EXIT_SESSION,
                    DEAD_SESSION_HINT,
                )
            return YtmError(text, EXIT_SESSION if phase == "costruzione" else EXIT_USAGE)

        if isinstance(exc, YTMusicServerError):
            body = str(exc)
            # --- sessione morta in scrittura: 401 ------------------------
            if "401" in body or "Unauthorized" in body or "must be signed in" in body:
                return YtmError(
                    f"HTTP 401 durante {where}: la sessione non e piu valida. ({text})",
                    EXIT_SESSION,
                    DEAD_SESSION_HINT,
                )
            # --- rate limit: 429 RATE_LIMIT_EXCEEDED --------------------
            if any(marker in body for marker in RATE_MARKERS):
                return YtmError(
                    f"rate limit durante {where}: {text}",
                    EXIT_GATED,
                    COOLDOWN_SOFT_HINT,
                    retryable=True,
                )
            # --- HTTP 400 senza marcatore di rate limit ------------------
            if BURST_MARKER.search(body):
                # NON e' un blocco e NON e' detto che sia un burst. Un 400
                # generico ("Sorry, something went wrong") arriva anche da un id
                # non valido o da una richiesta malformata: prescrivere un'ora
                # di attesa su un problema cosi' fa perdere tempo per niente e
                # lascia la playlist vuota senza spiegare perche'.
                return YtmError(
                    f"richiesta rifiutata dal server durante {where} (HTTP 400): {text}\n"
                    "  Questo NON e' un rate limit e NON e' un blocco anti-bot.\n"
                    "  Cause probabili, in ordine:\n"
                    "    - un videoId non valido: spazi, caratteri di troppo, CRLF\n"
                    "      letto male (gli id sono gia' ripuliti e validati prima di\n"
                    "      chiamare, quindi se arrivi qui il problema e' altrove)\n"
                    "    - un id non piu' disponibile sul catalogo\n"
                    "    - un blocco temporaneo sulle modifiche alle playlist\n"
                    "  Cosa fare: rilancia quando vuoi, non serve aspettare un'ora.\n"
                    "  Il lavoro fatto resta scritto: le scritture riprendono una\n"
                    "  per una. Se il 400 continua identico, il blocco e altrove.",
                    EXIT_USAGE,
                )
            # --- 5xx / timeout: transitorio, si ritenta -------------------
            if any(marker in body for marker in TRANSIENT_MARKERS):
                return YtmError(
                    f"errore transitorio del server durante {where}: {text}",
                    EXIT_GATED,
                    GATED_HINT,
                    retryable=True,
                )
            return YtmError(text, EXIT_GATED if transient_retry else EXIT_USAGE)

        # --- pagina HTML dove ci si aspetta JSON: challenge bot --------
        if isinstance(exc, json.JSONDecodeError):
            return YtmError(
                f"risposta non-JSON da YouTube durante {where} (pagina di verifica?): {text}",
                EXIT_GATED,
                cooldown_hint(hours=config.COOLDOWN_BLOCK_H),
            )

        # --- la firma vera della sessione morta: crash del parser -------
        if isinstance(exc, KeyError):
            probe = self.probe() if self._yt is not None else None
            if probe and (probe.get("yt_li") == "0" or probe.get("sign_in")):
                where_mark = f"yt_li={probe['yt_li']}" if probe.get("yt_li") else '"Sign in" nella risposta'
                return YtmError(
                    f"sessione morta in lettura ({where_mark}). Non e un 401: il server ha "
                    f"risposto con la pagina da ospite e il parser e andato in crash su di "
                    f"essa. ({text})",
                    EXIT_SESSION,
                    DEAD_SESSION_HINT,
                )
            # yt_li dice che sei dentro: NON e una sessione morta. E un brano
            # non leggibile o un bug del parser: si registra e si va avanti.
            return YtmError(
                f"campo atteso non trovato nella risposta ({where}): {text}\n"
                "  yt_li=1: la sessione e viva, e un brano non leggibile o un bug "
                "del parser. Nessun fermo: registro e proseguo.",
                EXIT_SESSION,
                None,
                soft=True,
            )

        import requests

        if isinstance(exc, requests.exceptions.RequestException):
            return YtmError(
                f"errore di rete durante {where}: {text}", EXIT_GATED, GATED_HINT, retryable=True
            )

        return YtmError(f"{name} durante {where}: {text}", EXIT_USAGE)