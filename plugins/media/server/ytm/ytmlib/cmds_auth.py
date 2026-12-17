"""`ytm auth` — l'unico comando che tocca Brave.

PERCHE' ESISTE COSI': la via comoda per riautenticarsi e far ripartire Brave con
`--remote-debugging-port` e leggere i cookie via DevTools Protocol. Ma quella
porta aperta e leggibile da qualsiasi processo locale: e la stessa tecnica che
userebbe un malware per rubare i cookie di sessione. Quindi il comando chiede
conferma a schermo prima di farlo, chiude la porta subito dopo, e ha
`--manual` per non aprire mai niente.

Promuove `.data/grab_auth.py` (throwaway del ticket 03). Tre trappole che
erano gia' state imparate a caro e che qui sono giuste per costruzione:
- il WebSocket va aperto SENZA header Origin (`suppress_origin=True`): con
  l'Origin Chromium risponde 403;
- il cookie header si costruisce SOLO con i domini `youtube.com`: il browser non
  manda i cookie di .google.com a youtube.com, e includerli significa spedire
  all'API le credenziali di Gmail, Drive e Cloud;
- il file deve contenere un header `authorization` con SAPISIDHASH: senza,
  `determine_auth_type()` classifica il file come token OAuth e `YTMusic()`
  esplode in costruzione. La libreria poi se lo ricalcola a ogni chiamata.

Non stampa mai il contenuto di browser.json, i valori dei cookie o gli header
di autenticazione: solo nomi, conteggi e lunghezze.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

from . import config, out
from .errors import EXIT_SESSION, EXIT_USAGE, YtmError

MANUAL_STEPS = """Come prendere la sessione a mano (nessuna porta di debug, nessun riavvio):

1. In Brave apri  music.youtube.com  con l'account giusto.
2. F12 -> scheda Network -> filtra "browse" -> clicca una canzone qualsiasi.
3. Trova la richiesta POST a /browse. Copia questi header:
     cookie            (deve contenere __Secure-3PAPISID)
     authorization     (se non c'e, va bene: lo costruisce ytm)
     x-goog-authuser   (0)
     origin            (https://music.youtube.com)
4. Salva il blocco in un file di testo (un header per riga, "nome: valore").
   Oppure: click destro sulla richiesta -> Copy as cURL, e incolla tutto in un file.
5. ytm auth --from-file <file>

Il comando costruisce da solo l'header authorization con SAPISIDHASH e scrive
.data/browser.json con permessi 600. Non serve toccare nient'altro.

Se il file che hai salvato contiene i cookie di google.com insieme a quelli di
youtube.com, toglili: a YouTube Music non servono e sono le credenziali di
Gmail, Drive e Cloud."""


def _brave_exe() -> str | None:
    local = os.environ.get("LOCALAPPDATA")
    program_files = os.environ.get("PROGRAMFILES")
    candidates = []
    if local:
        candidates.append(Path(local) / "BraveSoftware/Brave-Browser/Application/brave.exe")
    for base in (program_files, os.environ.get("PROGRAMFILES(X86)")):
        if base:
            candidates.append(Path(base) / "BraveSoftware/Brave-Browser/Application/brave.exe")
    found = shutil.which("brave")
    if found:
        candidates.append(Path(found))
    for candidate in candidates:
        if candidate.exists():
            return str(candidate)
    return None


def _port_open(port: int, timeout: float = 1.0) -> dict | None:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/version", timeout=timeout) as resp:
            return json.loads(resp.read())
    except (urllib.error.URLError, OSError, ValueError):
        return None


def _kill_brave() -> None:
    subprocess.run(["taskkill", "/IM", "brave.exe", "/F"], capture_output=True, check=False)
    for _ in range(30):
        if _port_open(config.DEBUG_PORT, timeout=0.4) is None:
            return
        time.sleep(0.5)


def _start_brave(exe: str, debug: bool) -> None:
    args = [exe]
    if debug:
        args.append(f"--remote-debugging-port={config.DEBUG_PORT}")
    args.append("https://music.youtube.com/")
    subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def _read_cookies() -> list[dict]:
    from websocket import create_connection

    version = _port_open(config.DEBUG_PORT, timeout=5)
    if version is None:
        raise YtmError(
            "Brave non ha aperto la porta di debug. Controlla che non ci sia un'altra "
            "istanza che occupa la porta e rilancia ytm auth.",
            EXIT_USAGE,
        )
    # suppress_origin=True: con l'header Origin Chromium risponde 403 Forbidden.
    ws = create_connection(version["webSocketDebuggerUrl"], timeout=20, suppress_origin=True)
    message_id = 0
    try:
        message_id += 1
        ws.send(json.dumps({"id": message_id, "id": message_id, "method": "Storage.getCookies"}))
        while True:
            message = json.loads(ws.recv())
            if message.get("id") == message_id:
                if "error" in message:
                    raise YtmError(f"DevTools Protocol ha risposto con un errore: {message['error']}", EXIT_USAGE)
                return message["result"]["cookies"]
    finally:
        ws.close()


def _youtube_cookies(cookies: list[dict]) -> list[dict]:
    """Solo i domini che una richiesta a music.youtube.com porta davvero."""
    relevant = sorted(
        (c for c in cookies if str(c.get("domain", "")).endswith("youtube.com")),
        key=lambda c: (c["domain"], c["name"]),
    )
    chosen, seen = [], set()
    for cookie in relevant:
        if cookie["name"] in seen:
            continue
        seen.add(cookie["name"])
        chosen.append(cookie)
    return chosen


def _write_auth(chosen: list[dict]) -> dict:
    papisid = next((c["value"] for c in chosen if c["name"] == "__Secure-3PAPISID"), None)
    if not papisid:
        raise YtmError(
            "nessun cookie __Secure-3PAPISID fra quelli di youtube.com: la sessione Google "
            "non e attiva in questo profilo. Accedi a music.youtube.com in Brave e rilancia.",
            EXIT_SESSION,
        )
    stamp = str(int(time.time()))
    digest = hashlib.sha1(f"{stamp} {papisid} {config.ORIGIN}".encode()).hexdigest()
    auth = {
        # Deve esserci anche se la libreria lo ricalcola a ogni chiamata: senza
        # una `authorization` con SAPISIDHASH, determine_auth_type() classifica
        # questo file come token OAuth e YTMusic() esplode in __init__.
        "authorization": f"SAPISIDHASH {stamp}_{digest}",
        "cookie": "; ".join(f"{c['name']}={c['value']}" for c in chosen),
        "origin": config.ORIGIN,
        "x-origin": config.ORIGIN,
        "x-goog-authuser": "0",
    }
    config.AUTH_PATH.parent.mkdir(parents=True, exist_ok=True)
    with config.AUTH_PATH.open("w", encoding="utf-8") as handle:
        json.dump(auth, handle, indent=2)
    try:
        os.chmod(config.AUTH_PATH, 0o600)
    except OSError:
        pass  # su Windows i permessi POSIX non esistono: si ignora
    return {"cookies": len(chosen), "bytes": config.AUTH_PATH.stat().st_size}


def _parse_header_file(path: Path) -> dict[str, str]:
    """Accetta un blocco di header (`nome: valore`) o una cURL copiata da DevTools."""
    text = path.read_text(encoding="utf-8", errors="replace")
    headers: dict[str, str] = {}
    if "curl" in text and "-H" in text:
        for match in re.findall(r"""-H\s+['"]([^'"]+)['"]""", text):
            if ":" in match:
                name, value = match.split(":", 1)
                headers[name.strip().lower()] = value.strip()
        for match in re.findall(r"""--cookie\s+['"]([^'"]+)['"]""", text):
            headers["cookie"] = match.strip()
    else:
        current = None
        for line in text.splitlines():
            if not line.strip():
                continue
            if line[0] not in " \t" and ":" in line:
                name, value = line.split(":", 1)
                current = name.strip().lower()
                headers[current] = value.strip()
            elif current:  # header continuato su piu righe
                headers[current] += " " + line.strip()
    return headers


def _auth_from_file(path: Path) -> dict:
    headers = _parse_header_file(path)
    names = sorted(headers)
    out.out(f"file letto: {path.name}  header trovati: {', '.join(names) if names else '(nessuno)'}")
    auth = {
        "authorization": headers.get("authorization", ""),
        "cookie": headers.get("cookie", ""),
        "origin": headers.get("origin") or headers.get("x-origin") or config.ORIGIN,
        "x-origin": headers.get("x-origin") or headers.get("origin") or config.ORIGIN,
        "x-goog-authuser": headers.get("x-goog-authuser", "0"),
    }
    cookies = [p.strip().split("=", 1)[0] for p in headers.get("cookie", "").split(";") if "=" in p]
    papisid = next(
        (p.split("=", 1)[1] for p in headers.get("cookie", "").split(";") if p.strip().startswith("__Secure-3PAPISID=")),
        None,
    )
    if not papisid:
        raise YtmError(
            "nel file non c'e __Secure-3PAPISID: hai copiato la richiesta giusta? "
            "Deve essere una POST a /browse su music.youtube.com.",
            EXIT_SESSION,
        )
    stamp = str(int(time.time()))
    digest = hashlib.sha1(f"{stamp} {papisid} {config.ORIGIN}".encode()).hexdigest()
    auth["authorization"] = f"SAPISIDHASH {stamp}_{digest}"  # ricalcolata comunque
    config.AUTH_PATH.parent.mkdir(parents=True, exist_ok=True)
    with config.AUTH_PATH.open("w", encoding="utf-8") as handle:
        json.dump(auth, handle, indent=2)
    return {"cookies": len(cookies), "bytes": config.AUTH_PATH.stat().st_size}


def run(args) -> int:
    if args.manual:
        out.out(MANUAL_STEPS)
        return 0

    if args.from_file:
        info = _auth_from_file(Path(args.from_file))
        out.kv("scritto", f"{config.relative(config.AUTH_PATH)} ({info['bytes']} byte, {info['cookies']} cookie)")
        out.out("verifica con: ytm doctor")
        return 0

    exe = _brave_exe()
    if not exe:
        out.out("Non trovo brave.exe. Installa Brave, oppure usa: ytm auth --manual")
        return EXIT_USAGE

    out.title("ytm auth - riavvio di Brave con la porta di debug")
    out.out("Sta per succedere:")
    out.out("  1. Brave si chiude")
    out.out(f"  2. Brave riparte con --remote-debugging-port={config.DEBUG_PORT} e una scheda")
    out.out("     su music.youtube.com")
    out.out("  3. ytm legge i cookie dei domini youtube.com via DevTools Protocol")
    out.out("  4. la porta si chiude e Brave riparte normale")
    out.out("")
    out.out("La porta e leggibile da qualsiasi processo locale per quei ~10 secondi.")
    if not sys.stdin.isatty():
        out.out("")
        out.out("Non c'e un terminale con cui chiedere conferma: uso --manual.")
        out.out(MANUAL_STEPS)
        return EXIT_USAGE
    try:
        answer = input("Procedo? [s/N] ").strip().lower()
    except (EOFError, KeyboardInterrupt):
        answer = ""
    if answer not in ("s", "si", "y", "yes"):
        out.out("Annullato. Nessuna porta aperta, nessun file toccato.")
        return EXIT_USAGE

    _kill_brave()
    _start_brave(exe, debug=True)
    version = None
    for _ in range(40):
        version = _port_open(config.DEBUG_PORT, timeout=1)
        if version:
            break
        time.sleep(0.5)
    try:
        if version is None:
            raise YtmError(
                "Brave non ha aperto la porta di debug entro 20 secondi.", EXIT_USAGE
            )
        cookies = _read_cookies()
        chosen = _youtube_cookies(cookies)
        out.kv("cookie nel browser", f"{len(cookies)} (di cui {len(chosen)} di domini youtube.com)")
        out.kv("nomi usati", ", ".join(c["name"] for c in chosen))
        info = _write_auth(chosen)
        out.kv("scritto", f"{config.relative(config.AUTH_PATH)} ({info['bytes']} byte, permessi 600)")
    finally:
        # La porta si chiude sempre, anche in caso di errore.
        _kill_brave()
        _start_brave(exe, debug=False)
        out.out("")
        out.out("porta di debug chiusa, Brave riavviato normale.")

    from .client import Ytm
    from .errors import YtmError as _YtmError

    client = Ytm(pacing=False)
    try:
        probe = client.probe()
        if probe.get("yt_li") != "1":
            out.out("")
            out.out(f"Attenzione: il server risponde con yt_li={probe.get('yt_li')} invece di 1.")
            out.out("Il file e stato scritto ma la sessione non risulta valida: ytm doctor per i dettagli.")
            return EXIT_SESSION
    except _YtmError as exc:
        out.out("")
        out.out(f"Attenzione: {exc.message}")
        return exc.code
    out.out("sessione verificata: il server ti riconosce (yt_li=1).")
    return 0