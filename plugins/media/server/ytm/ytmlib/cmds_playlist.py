"""Verbi di playlist: create, add, remove-items, edit, delete, list, show.

Distruttivi senza gate (scelta esplicita: l'agente puo cancellare quando glielo
chiedi), ma con una RICEVUTA: ogni operazione distruttiva stampa cosa ha
distrutto - titolo, numero di tracce, id - prima di uscire. Non e un freno, e
una traccia nel transcript accanto al comando che l'ha fatto sparire.

Due vincoli tecnici che vengono dalla ricerca e non si negoziano:
- `create_playlist` va chiamata VUOTA e poi popolata con `add_playlist_items`:
  passare `video_ids` in creazione non propaga la playlist al client web.
- niente scritture parallele, e pause da config.py fra una chiamata e l'altra.
"""

from __future__ import annotations

import json

from . import config, out
from .client import Ytm
from .errors import EXIT_USAGE, YtmError
from .ids import collect, validate

PRIVACY = ("PRIVATE", "PUBLIC", "UNLISTED")


def _privacy(args) -> str:
    if getattr(args, "public", False):
        return "PUBLIC"
    return "PRIVATE"


def run_list(args) -> int:
    client = Ytm()
    playlists = client.call("get_library_playlists", limit=None, kind="read")
    rows = []
    for p in playlists:
        count = p.get("count")
        if count is None and p["playlistId"] != "LM":
            try:
                count = len(client.call("get_playlist", p["playlistId"], limit=1000, kind="read").get("tracks", []))
            except YtmError:
                count = "?"
        rows.append([p["playlistId"], p.get("title", ""), str(count or "?"), p.get("description", "")])
    if args.json:
        out.emit_json({"count": len(playlists), "playlists": playlists})
        return 0
    out.out(f"{len(playlists)} playlist in libreria")
    out.out()
    out.table(rows, ["id", "titolo", "tracce", "nota"])
    return 0


def run_show(args) -> int:
    client = Ytm()
    playlist = client.call("get_playlist", args.playlist_id, limit=args.limit, kind="read")
    tracks = playlist.get("tracks", [])
    if args.json:
        out.emit_json(playlist)
        return 0
    out.kv("titolo", playlist.get("title"))
    out.kv("id", playlist.get("id"))
    out.kv("privacy", playlist.get("privacy"))
    out.kv("tracce", playlist.get("trackCount", len(tracks)))
    out.out()
    rows = [
        [
            t.get("videoId", ""),
            t.get("title", ""),
            ", ".join(a.get("name", "") for a in t.get("artists") or []),
            t.get("duration") or "",
            (t.get("videoType") or "").replace("MUSIC_VIDEO_TYPE_", ""),
        ]
        for t in tracks
    ]
    out.table(rows, ["id", "titolo", "artista", "durata", "tipo"])
    return 0


def run_create(args) -> int:
    if "<" in args.title or ">" in args.title:
        raise YtmError(
            "errore d'uso: il titolo non puo contenere < o > (la libreria li rifiuta)", EXIT_USAGE
        )
    client = Ytm()
    # VUOTA, SEMPRE. Passare video_ids in creazione non propaga la playlist al
    # client web (issue #19): si crea e poi si popola con add.
    playlist_id = client.call(
        "create_playlist",
        args.title,
        args.description or "",
        privacy_status=_privacy(args),
        kind="write",
    )
    if args.json:
        out.emit_json({"playlistId": playlist_id, "title": args.title, "privacy": _privacy(args)})
        return 0
    out.out("playlist creata")
    out.kv("titolo", args.title)
    out.kv("id", playlist_id)
    out.kv("privacy", _privacy(args))
    out.kv("url", f"https://music.youtube.com/playlist?list={playlist_id}")
    out.out("")
    out.out("Nota: creata vuota di proposito (la libreria non propaga le playlist")
    out.out("popolate in creazione). Per riempirla: ytm playlist add <id> <videoId...>")
    return 0


def run_add(args) -> int:
    ids = validate(collect(args.video_ids, args.file))
    client = Ytm()
    added = 0
    batches = 0
    for start in range(0, len(ids), config.PLAYLIST_BATCH):
        chunk = ids[start : start + config.PLAYLIST_BATCH]
        batches += 1
        response = client.call(
            "add_playlist_items",
            args.playlist_id,
            chunk,
            duplicates=args.duplicates,
            kind="write",
        )
        status = response.get("status") if isinstance(response, dict) else str(response)
        if isinstance(response, dict) and status != "STATUS_SUCCEEDED":
            raise YtmError(
                f"YT Music ha rifiutato il blocco {batches}: status={status}. "
                "Con duplicates=False un duplicato fa fallire tutto il blocco: "
                "riprova con --duplicates oppure togli la traccia gia presente.",
                EXIT_USAGE,
            )
        added += len(chunk)
    if args.json:
        out.emit_json({"playlistId": args.playlist_id, "added": added, "batches": batches})
        return 0
    out.out(f"{added} tracce aggiunte a {args.playlist_id} ({batches} blocchi da {config.PLAYLIST_BATCH})")
    return 0


def run_remove_items(args) -> int:
    ids = validate(collect(args.video_ids, args.file))
    client = Ytm()
    playlist = client.call("get_playlist", args.playlist_id, limit=None, kind="read")
    wanted = set(ids)
    present = [t for t in playlist.get("tracks", []) if t.get("videoId") in wanted]
    missing = wanted - {t.get("videoId") for t in present}
    removable = [t for t in present if "setVideoId" in t]
    if not removable:
        raise YtmError(
            "nessuna delle tracce richieste e rimovibile: o non sono in questa playlist, "
            "o manca il setVideoId (si ottiene solo su playlist di tua proprieta').",
            EXIT_USAGE,
        )
    client.call("remove_playlist_items", args.playlist_id, removable, kind="write")

    # RICEVUTA: cosa e sparito, per poterlo ricostruire.
    out.title("ricevuta - rimosso dalla playlist")
    out.kv("playlist", f"{playlist.get('title')} ({playlist.get('id')})")
    out.kv("tracce rimosse", len(removable))
    out.table(
        [[t.get("videoId", ""), t.get("title", "")] for t in removable], ["id", "titolo"]
    )
    if missing:
        out.out("")
        out.out(f"non erano in questa playlist, ignorate: {', '.join(sorted(missing))}")
    return 0


def run_edit(args) -> int:
    if not (args.title or args.description or args.privacy):
        raise YtmError(
            "errore d'uso: indica almeno uno tra --title, --description, --privacy", EXIT_USAGE
        )
    if args.privacy and args.privacy.upper() not in PRIVACY:
        raise YtmError(f"errore d'uso: --privacy deve essere uno di {', '.join(PRIVACY)}", EXIT_USAGE)
    client = Ytm()
    before = client.call("get_playlist", args.playlist_id, limit=1, kind="read")
    client.call(
        "edit_playlist",
        args.playlist_id,
        title=args.title,
        description=args.description,
        privacyStatus=args.privacy.upper() if args.privacy else None,
        kind="write",
    )
    after = client.call("get_playlist", args.playlist_id, limit=1, kind="read")
    payload = {
        "playlistId": args.playlist_id,
        "prima": {k: before.get(k) for k in ("title", "privacy")},
        "dopo": {k: after.get(k) for k in ("title", "privacy")},
    }
    if args.json:
        out.emit_json(payload)
        return 0
    out.out("playlist modificata")
    out.kv("id", args.playlist_id)
    for key in ("title", "privacy"):
        if payload["prima"][key] != payload["dopo"][key]:
            out.kv(key, f"{payload['prima'][key]} -> {payload['dopo'][key]}")
    return 0


def run_delete(args) -> int:
    client = Ytm()
    playlist = client.call("get_playlist", args.playlist_id, limit=None, kind="read")
    tracks = playlist.get("tracks", [])
    client.call("delete_playlist", args.playlist_id, kind="write")
    if args.json:
        out.emit_json(
            {
                "distrutto": {
                    "playlistId": args.playlist_id,
                    "title": playlist.get("title"),
                    "tracce": len(tracks),
                    "videoIds": [t.get("videoId") for t in tracks],
                }
            }
        )
        return 0
    # RICEVUTA: cosa ha distrutto questo comando.
    out.title("ricevuta - playlist distrutta")
    out.kv("titolo", playlist.get("title"))
    out.kv("id", playlist.get("id"))
    out.kv("tracce perse", len(tracks))
    if tracks:
        out.table(
            [[t.get("videoId", ""), t.get("title", "")] for t in tracks[:20]], ["id", "titolo"]
        )
        if len(tracks) > 20:
            out.out(f"... altre {len(tracks) - 20} tracce")
    return 0