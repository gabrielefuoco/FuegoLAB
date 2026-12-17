"""`ytm like` / `ytm unlike` — i Liked Songs di YouTube Music.

I Liked Songs NON sono una playlist: sono uno stato, e l'unico modo di
scriverli e `rate_song(videoId, "LIKE")`. Non esiste `playlist add` sui
preferiti, perche non esiste la playlist.

`like` salta quello che e gia piaciuto: la realta' (`get_liked_songs`) vince
sempre sul file locale. Ogni scrittura lascia una riga `write` nello stato, cosi
un'interruzione a meta' si riprende senza rifare niente.

`unlike` mette INDIFFERENT: toglie il like. Non e mai chiamato dalla
migrazione, che per principio non toglie niente (un like tuo e una tua scelta,
non un errore da correggere).
"""

from __future__ import annotations

from . import out
from .client import Ytm
from .errors import EXIT_USAGE, YtmError
from .ids import collect, validate
from .state import Chronicle


def _parse(args) -> list[str]:
    return validate(collect(args.video_ids, args.file))


def _log(args, line: str = "") -> None:
    """Le righe di progresso: con --json vanno su stderr, cosi' stdout resta un solo oggetto JSON.

    (Il collaudo dal vivo ha visto il like mettere il like su YouTube Music e poi
    rispondere 502 "ytm non ha restituito JSON valido": le righe di progresso
    finivano su stdout prima del JSON. Stessa regola dei verbi playlist.)
    """
    if getattr(args, "json", False):
        out.err(line)
    else:
        out.out(line)


def _titles_of(playlist: dict) -> dict[str, str]:
    return {t.get("videoId"): t.get("title", "") for t in playlist.get("tracks", [])}


def _like_state(client: Ytm) -> tuple[set[str], dict[str, str]]:
    liked = client.call("get_liked_songs", limit=1000, kind="read")
    tracks = liked.get("tracks", [])
    return {t.get("videoId") for t in tracks}, _titles_of(liked)


def run_like(args) -> int:
    ids = _parse(args)
    client = Ytm()
    already, titles = _like_state(client)
    state = Chronicle()
    liked, skipped, failed = [], [], []

    for index, video_id in enumerate(ids, 1):
        if video_id in already:
            skipped.append(video_id)
            _log(args, f"[{index}/{len(ids)}] gia piaciuto, salto: {video_id} {titles.get(video_id, '')}")
            continue
        try:
            client.call("rate_song", video_id, "LIKE", kind="write", idempotent=True)
            liked.append(video_id)
            # Chiave `yt:<videoId>`: l'identita' di una traccia e globale, un
            # brano e un brano anche se lo si incontra in due playlist.
            state.append_write(f"yt:{video_id}", op="like", video_id=video_id, ok=True)
            _log(args, f"[{index}/{len(ids)}] like ok: {video_id} {titles.get(video_id, '')}")
        except YtmError as exc:
            failed.append((video_id, exc.message))
            _log(args, f"[{index}/{len(ids)}] FALLITO {video_id}: {exc.message}")
            if not exc.soft:
                # 401, gating, circuit breaker: qui si ferma tutto.
                _log(args, "")
                _log(args, exc.hint or "")
                _summary(liked, skipped, failed, args)
                raise

    _summary(liked, skipped, failed, args)
    return 0 if not failed else 3


def run_unlike(args) -> int:
    ids = _parse(args)
    client = Ytm()
    already, titles = _like_state(client)
    removed, skipped, failed = [], [], []
    for index, video_id in enumerate(ids, 1):
        if video_id not in already:
            skipped.append(video_id)
            _log(args, f"[{index}/{len(ids)}] non era piaciuto, niente da togliere: {video_id}")
            continue
        try:
            client.call("rate_song", video_id, "INDIFFERENT", kind="write", idempotent=True)
            removed.append(video_id)
            _log(args, f"[{index}/{len(ids)}] like tolto: {video_id} {titles.get(video_id, '')}")
        except YtmError as exc:
            failed.append((video_id, exc.message))
            _log(args, f"[{index}/{len(ids)}] FALLITO {video_id}: {exc.message}")
            if not exc.soft:
                _summary(removed, skipped, failed, args, verb="tolti")
                raise
    if args.json:
        _summary(removed, skipped, failed, args, verb="tolti")
        return 0 if not failed else 3
    # RICEVUTA: cosa e stato tolto.
    out.out("")
    out.out(f"like tolti: {len(removed)}")
    if removed:
        out.table([[v, titles.get(v, "")] for v in removed], ["id", "titolo"])
    return 0 if not failed else 3


def _summary(
    done: list[str],
    skipped: list[str],
    failed: list,
    args,
    *,
    verb: str = "piaciuti",
) -> None:
    if args.json:
        out.emit_json(
            {
                verb: done,
                "saltati": skipped,
                "falliti": [{"videoId": v, "errore": m} for v, m in failed],
            }
        )
        return
    out.out("")
    out.kv(f"like {verb}" if verb == "tolti" else "like messi", len(done))
    out.kv("saltati", len(skipped))
    out.kv("falliti", len(failed))