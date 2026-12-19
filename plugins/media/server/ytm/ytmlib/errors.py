"""Codici di uscita e classificazione degli errori.

0 ok
1 sessione morta (o non diagnosticabile): il CLI non prova a ripararla
2 errore d'uso: comando sbagliato, argomenti mancanti, id inesistente
3 rate limit, gating anti-bot, blocco temporaneo, errore di rete
4 azione non disponibile per uno o piu elementi (niente token, video non
  salvabile in libreria): non e un rate limit e non si ritenta piu tardi

La regola che non si negozia: `ytm auth` non parte mai da solo. Quando la
sessione e morta ogni comando dice cosa fare ed esce con 1.
"""

from __future__ import annotations

import re

EXIT_OK = 0
EXIT_SESSION = 1
EXIT_USAGE = 2
EXIT_GATED = 3
EXIT_UNAVAILABLE = 4

# Segreti che non devono mai arrivare alla console, nemmeno dentro il testo di
# un'eccezione. Sono qui perche una stringa d'errore non la controlliamo:
# puo contenere pezzi di richiesta o risposta.
_SECRET_PATTERNS = (
    (re.compile(r"SAPISIDHASH\s+\S+"), "SAPISIDHASH [redatto]"),
    (
        re.compile(
            r"(__Secure-3PAPISID|__Secure-1PAPISID|__Secure-3PSID|SAPISID|SID|HSID|SSID|APISID|NID)"
            r"\s*=\s*[^;\s\"']+"
        ),
        r"\1=[redatto]",
    ),
    (re.compile(r"\b[A-Za-z0-9_\-]{48,}\b"), "[token redatto]"),
)

DEAD_SESSION_HINT = (
    "sessione morta: i cookie non valgono piu.\n"
    "  cosa fare: ytm auth            (riavvia Brave ~10s con la porta di debug)\n"
    "           ytm auth --manual   (istruzioni per copiare gli header a mano)\n"
    "  ytm auth non parte mai da solo: e un tuo comando esplicito."
)

GATED_HINT = (
    "YouTube ha chiesto una verifica o ha bloccato l'azione.\n"
    "  NON insistere: apri music.youtube.com in Brave e accetta il dialogo, poi\n"
    "  riprendi lo stesso comando. Lo stato in .data/state/migration.jsonl dice\n"
    "  dove ti eri fermato: le scritture si ritentano una per una.\n"
    "  Se e un blocco d'account, il cooldown e di 12-24 ore."
)

COOLDOWN_SOFT_HINT = (
    "Dopo un rate limit soft: riprendi fra 60 minuti.\n"
    "  Rilancia lo stesso comando: lo stato dice cosa e gia stato scritto e le\n"
    "  scritture riprendono da sole, una per una."
)


def usage(message: str) -> YtmError:
    return YtmError(f"errore d'uso: {message}", EXIT_USAGE)


def cooldown_hint(minutes: int = 60, hours: tuple[int, int] | None = None) -> str:
    if hours:
        return (
            f"Blocco d'account: non riprovare prima di {hours[0]}-{hours[1]} ore.\n"
            "  Apri music.youtube.com in Brave dalla stessa connessione e accetta la verifica."
        )
    return COOLDOWN_SOFT_HINT


class YtmError(Exception):
    """Errore con codice di uscita, suggerimento e un flag `soft`.

    `soft=True` vuol dire: questo singolo elemento e un problema suo (un brano
    illeggibile, un candidato sparito), non della sessione. Chi lavora in un
    ciclo lo registra e va avanti; gli altri comandi lo mostrano e basta.
    """

    def __init__(
        self,
        message: str,
        code: int = EXIT_USAGE,
        hint: str | None = None,
        soft: bool = False,
        retryable: bool = False,
    ):
        super().__init__(message)
        self.message = message
        self.code = code
        self.hint = hint
        self.soft = soft
        # retryable=True solo per i transienti (429, 400 di burst, 5xx, rete).
        # Un gating anti-bot NON e retryable: ritentare su un blocco e il modo
        # piu rapido di farsi bloccare per davvero.
        self.retryable = retryable


def usage(message: str) -> YtmError:
    return YtmError(f"errore d'uso: {message}", EXIT_USAGE)


def safe_error(exc: BaseException, limit: int = 300) -> str:
    """Descrizione di un'eccezione, senza segreti e senza cattedrali di testo."""
    text = f"{type(exc).__name__}: {exc}"
    for pattern, replacement in _SECRET_PATTERNS:
        text = pattern.sub(replacement, text)
    text = " ".join(text.split())
    if len(text) > limit:
        text = text[: limit - 3] + "..."
    return text