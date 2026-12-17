"""Comandi di lettura e diagnostica: doctor, search, library songs, history.

Nessuno di questi scrive sull'account. Nessuno di questi ripara la sessione:
se e morta dicono cosa fare ed escono con codice 1. L'unico comando che
riavvia Brave e `ytm auth`, e parte solo se lo chiedi tu esplicitamente.
"""

from __future__ import annotations

from . import config, out
from .client import Ytm
from .errors import EXIT_SESSION, EXIT_USAGE, YtmError
from .state import Chronicle

SEARCH_FILTERS = (
    "songs",
    "videos",
    "albums",
    "artists",
    "playlists",
    "community_playlists",
    "featured_playlists",
    "profiles",
    "podcasts",
    "episodes",
)


def mask(name: str) -> str:
    """Il nome dell'account non serve a nessuno e non e roba da stampare."""
    name = (name or "").strip()
    return (name[:2] + "..." + name[-1:]) if len(name) > 4 else ("(vuoto)" if not name else name[:1] + "...")


def run_doctor(args) -> int:
    client = Ytm(pacing=False)
    payload: dict = {"auth": config.relative(config.AUTH_PATH), "checks": []}

    probe = client.probe()
    payload["yt_li"] = probe.get("yt_li")
    payload["http"] = probe.get("http")
    payload["sign_in_in_payload"] = probe.get("sign_in")
    if not probe.get("reachable"):
        payload["esito"] = "MORTA"
        if probe.get("http") == 401:
            payload["motivo"] = (
                "HTTP 401: il server non accetta piu i cookie di questa sessione."
            )
        else:
            payload["motivo"] = f"il server non e raggiungibile: {probe.get('note')}"
        _print_doctor(payload, json=args.json)
        return EXIT_SESSION

    dead = client.is_dead(probe)
    if not dead and probe.get("yt_li") != "1":
        payload["note"] = (
            "yt_li non presente nella risposta: non e una firma di sessione morta, "
            "provo con una lettura vera."
        )

    if dead:
        payload["esito"] = "MORTA"
        payload["motivo"] = (
            "la risposta non contiene i dati attesi: il server sta servendo la pagina "
            "da ospite."
            + (f" (yt_li={probe['yt_li']})" if probe.get("yt_li") else ' ("Sign in" nella risposta)')
        )
        payload["nota"] = (
            "non e un 401: la libreria presenta la sessione morta come KeyError del "
            "parser, quindi non fidarti delle eccezioni, guarda questo campo."
        )
        _print_doctor(payload, json=args.json)
        return EXIT_SESSION

    checks = payload["checks"]
    try:
        info = client.call("get_account_info")
        checks.append({"check": "get_account_info", "ok": True, "detail": f"account {mask(info.get('accountName'))}"})
    except YtmError as exc:
        checks.append({"check": "get_account_info", "ok": False, "detail": exc.message})
        payload["esito"] = "MORTA"
        payload["motivo"] = exc.message
        payload["hint"] = exc.hint
        _print_doctor(payload, json=args.json)
        return exc.code

    try:
        liked = client.call("get_liked_songs", limit=1000)
        count = len(liked.get("tracks", []))
        checks.append({"check": "get_liked_songs", "ok": True, "detail": f"{count} brani gia piaciuti"})
    except YtmError as exc:
        if exc.soft:
            checks.append({"check": "get_liked_songs", "ok": False, "detail": exc.message})
        else:
            payload["esito"] = "MORTA"
            payload["motivo"] = exc.message
            payload["hint"] = exc.hint
            _print_doctor(payload, json=args.json)
            return exc.code

    try:
        playlists = client.call("get_library_playlists", limit=None)
        names = ", ".join(p.get("title", "?") for p in playlists)
        checks.append({"check": "get_library_playlists", "ok": True, "detail": f"{len(playlists)} playlist: {names}"})
    except YtmError as exc:
        checks.append({"check": "get_library_playlists", "ok": False, "detail": exc.message})

    state = Chronicle()
    counts = state.counts()
    payload["stato"] = counts
    checks.append(
        {
            "check": "stato locale",
            "ok": True,
            "detail": (
                f"{config.relative(config.STATE_PATH)}: {counts['match']} match "
                f"({counts['decision']} decise, {counts['pending']} in attesa), "
                f"{counts['write_ok']} scritture riuscite"
            ),
        }
    )
    if state.truncated_last_line:
        checks.append(
            {"check": "stato locale", "ok": False, "detail": "ultima riga troncata: una run e crashata, il resto e integro"}
        )

    payload["esito"] = "VIVA"
    _print_doctor(payload, json=args.json)
    return 0


def _print_doctor(payload: dict, json: bool) -> None:
    if json:
        out.emit_json(payload)
        return
    out.out(f"esito: {payload.get('esito')}")
    out.kv("sessione", payload["auth"])
    if payload.get("yt_li") is not None:
        out.kv("yt_li", f"{payload['yt_li']}  (1 = il server ti riconosce, 0 = pagina da ospite)")
    if payload.get("http"):
        out.kv("http", payload["http"])
    if payload.get("motivo"):
        out.out("")
        out.out(payload["motivo"])
    if payload.get("nota"):
        out.out("")
        out.out(payload["nota"])
    out.out("")
    for check in payload["checks"]:
        out.out(f"  {check['check']:<24} {'ok ' if check['ok'] else 'KO '} {check['detail']}")
    if payload.get("hint"):
        out.out("")
        out.out(payload["hint"])
    elif payload.get("esito") == "MORTA":
        out.out("")
        out.out("  cosa fare: ytm auth   (riavvia Brave ~10s con la porta di debug)")
        out.out("           ytm auth --manual   (istruzioni per copiare gli header a mano)")
        out.out("  ytm auth non parte mai da solo: e un tuo comando esplicito.")


def _row_for(raw: dict) -> list[str]:
    identifier = raw.get("videoId") or raw.get("playlistId") or raw.get("browseId") or ""
    who = ", ".join(a.get("name", "") for a in raw.get("artists") or [])
    if not who:
        who = raw.get("category") or raw.get("subtitle") or (raw.get("author") or {}).get("name") or ""
    return [
        str(identifier),
        raw.get("title") or "",
        who,
        raw.get("duration") or "",
        (raw.get("videoType") or "").replace("MUSIC_VIDEO_TYPE_", ""),
        "E" if raw.get("isExplicit") else "clean",
    ]


def run_search(args) -> int:
    if args.filter not in SEARCH_FILTERS:
        raise YtmError(
            f"errore d'uso: --filter deve essere uno di {', '.join(SEARCH_FILTERS)}", EXIT_USAGE
        )
    client = Ytm()
    raw = client.call("search", args.query, filter=args.filter, limit=args.limit, kind="read")
    # Attenzione: in ytmusicapi 1.12.3 `search(limit=N)` restituisce comunque una
    # pagina intera di 20 risultati. Il limite lo applichiamo qui, o il matching
    # valuterebbe 20 candidati invece dei 5 che vuole la ricerca.
    results = raw[: args.limit] if args.limit else raw
    if args.json:
        out.emit_json(
            {"query": args.query, "filter": args.filter, "count": len(results), "results": results}
        )
        return 0
    out.out(f"{len(results)} risultati per '{args.query}' (filter={args.filter})")
    out.out()
    out.table([_row_for(r) for r in results], ["id", "titolo", "artista", "durata", "tipo", "flag"])
    return 0


def run_library_songs(args) -> int:
    client = Ytm()
    songs = client.call("get_library_songs", limit=args.limit, kind="read")
    if args.json:
        out.emit_json({"count": len(songs), "songs": songs})
        return 0
    out.out(f"{len(songs)} brani in libreria (Libreria -> Canzoni)")
    out.out()
    out.table([_row_for(s) for s in songs], ["id", "titolo", "artista", "durata", "tipo", "flag"])
    return 0


def run_history(args) -> int:
    client = Ytm()
    history = client.call("get_history", kind="read")
    history = history[: args.limit] if args.limit else history
    if args.json:
        out.emit_json({"count": len(history), "history": history})
        return 0
    out.out(f"{len(history)} ascolti (dal piu recente)")
    out.out()
    out.table([_row_for(h) for h in history], ["id", "titolo", "artista", "durata", "tipo", "flag"])
    return 0