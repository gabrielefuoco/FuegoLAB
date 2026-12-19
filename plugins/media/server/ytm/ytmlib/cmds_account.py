"""Comandi dell'account YouTube Music: info account, libreria, iscrizioni.

Tutti i comandi passano da `Ytm.call` (pacing, classificazione errori) e
rispettano il contratto dei codici di uscita (0 ok, 1 sessione morta, 2 uso,
3 rate limit/gating). Le scritture sono sempre esplicite: l'agente le propone
via card HITL, alla conferma il wrapper lancia il comando.
"""

from __future__ import annotations

from . import out
from .client import Ytm
from .errors import EXIT_USAGE, YtmError
from .ids import clean_id, collect, validate


def _parse_ids(args) -> list[str]:
    return validate(collect(getattr(args, "video_ids", []) or [], getattr(args, "file", None)))


def _parse_channel_ids(values) -> list[str]:
    ids = [clean_id(v) for v in (values or []) if clean_id(v)]
    if not ids:
        raise YtmError("errore d'uso: serve almeno un channelId (UC...)", EXIT_USAGE)
    seen, unique = set(), []
    for cid in ids:
        if cid not in seen:
            seen.add(cid)
            unique.append(cid)
    return unique


def run_account_info(args) -> int:
    client = Ytm()
    info = client.call("get_account_info", kind="read")
    payload = {
        "accountName": info.get("accountName"),
        "channelHandle": info.get("channelHandle"),
        "accountPhotoUrl": info.get("accountPhotoUrl"),
    }
    if args.json:
        out.emit_json(payload)
        return 0
    out.kv("account", payload.get("accountName"))
    if payload.get("channelHandle"):
        out.kv("handle", payload.get("channelHandle"))
    return 0


def run_library_liked(args) -> int:
    client = Ytm()
    limit = max(1, int(args.limit or 25))
    liked = client.call("get_liked_songs", limit=limit, kind="read")
    tracks = liked.get("tracks", []) if isinstance(liked, dict) else []
    tracks = tracks[:limit]
    if args.json:
        out.emit_json({"count": len(tracks), "tracks": tracks})
        return 0
    out.out(f"{len(tracks)} brani piaciuti")
    out.table(
        [[t.get("videoId", ""), t.get("title", "")] for t in tracks],
        ["id", "titolo"],
    )
    return 0


def run_library_albums(args) -> int:
    client = Ytm()
    limit = max(1, int(args.limit or 25))
    albums = client.call("get_library_albums", limit=limit, kind="read")
    if args.json:
        out.emit_json({"count": len(albums), "albums": albums})
        return 0
    out.out(f"{len(albums)} album in libreria")
    out.table(
        [[a.get("browseId", ""), a.get("title", "")] for a in albums],
        ["id", "titolo"],
    )
    return 0


def run_library_artists(args) -> int:
    client = Ytm()
    limit = max(1, int(args.limit or 25))
    artists = client.call("get_library_artists", limit=limit, kind="read")
    if args.json:
        out.emit_json({"count": len(artists), "artists": artists})
        return 0
    out.out(f"{len(artists)} artisti in libreria")
    out.table(
        [[a.get("browseId", ""), a.get("artist", "")] for a in artists],
        ["id", "artista"],
    )
    return 0


def run_library_subscriptions(args) -> int:
    client = Ytm()
    limit = max(1, int(args.limit or 25))
    subscriptions = client.call("get_library_subscriptions", limit=limit, kind="read")
    if args.json:
        out.emit_json({"count": len(subscriptions), "subscriptions": subscriptions})
        return 0
    out.out(f"{len(subscriptions)} iscrizioni artista")
    out.table(
        [[a.get("browseId", ""), a.get("artist", "")] for a in subscriptions],
        ["id", "artista"],
    )
    return 0


def _library_token(client: Ytm, video_id: str, action: str) -> tuple[str | None, bool | None]:
    """Trova il feedbackToken per aggiungere/togliere un brano dalla libreria."""
    watch = client.call("get_watch_playlist", videoId=video_id, limit=1, kind="read")
    tracks = watch.get("tracks", []) if isinstance(watch, dict) else []
    for track in tracks:
        if track.get("videoId") != video_id:
            continue
        tokens = track.get("feedbackTokens") or {}
        if isinstance(tokens, dict):
            token = tokens.get(action)
            if isinstance(token, str) and token:
                return token, track.get("inLibrary")
        return None, track.get("inLibrary")
    return None, None


def _run_library_change(args, action: str) -> int:
    ids = _parse_ids(args)
    client = Ytm()
    done, skipped, failed = [], [], []
    already_key = "added" if action == "add" else "removed"
    for index, video_id in enumerate(ids, 1):
        if args.json:
            out.err(f"[{index}/{len(ids)}] libreria: {video_id}")
        try:
            token, in_library = _library_token(client, video_id, action)
            if in_library is True and action == "add":
                skipped.append(video_id)
                continue
            if in_library is False and action == "remove":
                skipped.append(video_id)
                continue
            if not token:
                failed.append({"videoId": video_id, "errore": "feedbackToken non disponibile"})
                continue
            client.call("edit_song_library_status", [token], kind="write")
            done.append(video_id)
        except YtmError as exc:
            failed.append({"videoId": video_id, "errore": exc.message})
            if not exc.soft:
                if args.json:
                    out.emit_json(
                        {
                            already_key: done,
                            "saltati": skipped,
                            "falliti": failed,
                        }
                    )
                raise
    if args.json:
        out.emit_json({already_key: done, "saltati": skipped, "falliti": failed})
        return 0 if not failed else 3
    out.kv(already_key, len(done))
    out.kv("saltati", len(skipped))
    out.kv("falliti", len(failed))
    return 0 if not failed else 3


def run_library_add(args) -> int:
    return _run_library_change(args, "add")


def run_library_remove(args) -> int:
    return _run_library_change(args, "remove")


def run_library_subscribe(args) -> int:
    ids = _parse_channel_ids(args.channel_ids)
    client = Ytm()
    done, failed = [], []
    for index, channel_id in enumerate(ids, 1):
        if args.json:
            out.err(f"[{index}/{len(ids)}] iscrizione: {channel_id}")
        try:
            client.call("subscribe_artist", channel_id, kind="write")
            done.append(channel_id)
        except YtmError as exc:
            failed.append({"channelId": channel_id, "errore": exc.message})
            if not exc.soft:
                if args.json:
                    out.emit_json({"iscritti": done, "falliti": failed})
                raise
    if args.json:
        out.emit_json({"iscritti": done, "falliti": failed})
        return 0 if not failed else 3
    out.kv("iscritti", len(done))
    out.kv("falliti", len(failed))
    return 0 if not failed else 3


def run_library_unsubscribe(args) -> int:
    ids = _parse_channel_ids(args.channel_ids)
    client = Ytm()
    try:
        client.call("unsubscribe_artists", ids, kind="write")
    except YtmError as exc:
        if args.json:
            out.emit_json({"disiscritti": [], "falliti": [{"channelId": cid, "errore": exc.message} for cid in ids]})
        raise
    if args.json:
        out.emit_json({"disiscritti": ids, "falliti": []})
        return 0
    out.kv("disiscritti", len(ids))
    return 0
