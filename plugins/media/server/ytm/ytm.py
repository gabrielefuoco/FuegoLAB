#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = [
#   "ytmusicapi>=1.12",
#   "websocket-client>=1.7",
# ]
# ///
"""ytm - il CLI di YouTube Music per questa skill.

Dipendenze dichiarate qui (PEP 723): si esegue con `uv run bin/ytm.py ...` e non
installa niente a livello di sistema. `uv` crea l'ambiente, lo butta via e ci
mette dentro ytmusicapi.

Codici di uscita: 0 ok | 1 sessione morta | 2 errore d'uso | 3 rate limit, gating.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

# Nessun .pyc dentro la skill: `bin/ytmlib/__pycache__` finirebbe nel repo
# insieme al codice, e la skill non ha niente che debba essere versionato tranne
# se stessa. Costo: qualche millisecondo di compilazione a ogni esecuzione.
sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

from ytmlib import cmds_auth, cmds_account, cmds_decide, cmds_like, cmds_migrate, cmds_playlist, cmds_read  # noqa: E402
from ytmlib import out  # noqa: E402
from ytmlib.errors import EXIT_GATED, EXIT_OK, EXIT_USAGE, YtmError  # noqa: E402

EPILOG = """\
esempi:
  ytm doctor                              la sessione e viva?
  ytm search "daft punk get lucky"         candidati dal catalogo
  ytm playlist list                        cosa c'e in libreria
  ytm playlist create "ZZ test"            (vuota di proposito, poi si popola)
  ytm playlist add <id> <videoId...>       50 id per blocco
  ytm playlist delete <id>                 stampa cosa ha distrutto
  ytm like <videoId...>                    salta quello che e gia piaciuto
  ytm migrate .data/export/Liked_Songs.csv dry-run: match + report, zero scritture
  ytm decide --group EXPLICIT_MISMATCH --accept-suggested
  ytm migrate .data/export/Liked_Songs.csv --apply
  ytm migrate .data/export/PALEEE.csv --to-playlist "PALEEE" --apply

sessione morta: nessun comando la ripara da solo. ytm auth e tuo esplicito.
"""


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="ytm",
        description="YouTube Music da riga di comando, con la sessione di Brave.",
        epilog=EPILOG,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    sub = parser.add_subparsers(dest="cmd", required=True, metavar="<comando>")

    # --- sessione -------------------------------------------------------
    auth = sub.add_parser("auth", help="prende (o ricarica) la sessione da Brave")
    auth.add_argument("--manual", action="store_true", help="solo istruzioni, non aprire porte")
    auth.add_argument("--from-file", metavar="PATH", help="header o cURL copiati da DevTools")
    auth.set_defaults(func=cmds_auth.run)

    doctor = sub.add_parser("doctor", help="stato della sessione e diagnosi")
    doctor.add_argument("--json", action="store_true")
    doctor.set_defaults(func=cmds_read.run_doctor)

    # --- letture --------------------------------------------------------
    search = sub.add_parser("search", help="cerca nel catalogo")
    search.add_argument("query")
    search.add_argument("--limit", type=int, default=10)
    search.add_argument("--filter", default="songs", help="songs, videos, albums, artists, playlists, ...")
    search.add_argument("--json", action="store_true")
    search.set_defaults(func=cmds_read.run_search)

    library = sub.add_parser("library", help="cosa e gia in libreria")
    library_sub = library.add_subparsers(dest="sub", required=True, metavar="<sottocomando>")
    songs = library_sub.add_parser("songs", help="brani in Libreria -> Canzoni")
    songs.add_argument("--limit", type=int, default=25)
    songs.add_argument("--json", action="store_true")
    songs.set_defaults(func=cmds_read.run_library_songs)

    liked = library_sub.add_parser("liked", help="brani piaciuti (Liked Songs)")
    liked.add_argument("--limit", type=int, default=25)
    liked.add_argument("--json", action="store_true")
    liked.set_defaults(func=cmds_account.run_library_liked)

    albums = library_sub.add_parser("albums", help="album in libreria")
    albums.add_argument("--limit", type=int, default=25)
    albums.add_argument("--json", action="store_true")
    albums.set_defaults(func=cmds_account.run_library_albums)

    artists = library_sub.add_parser("artists", help="artisti in libreria")
    artists.add_argument("--limit", type=int, default=25)
    artists.add_argument("--json", action="store_true")
    artists.set_defaults(func=cmds_account.run_library_artists)

    subscriptions = library_sub.add_parser("subscriptions", help="artisti a cui sei iscritto")
    subscriptions.add_argument("--limit", type=int, default=25)
    subscriptions.add_argument("--json", action="store_true")
    subscriptions.set_defaults(func=cmds_account.run_library_subscriptions)

    lib_add = library_sub.add_parser("add", help="salva brani nella libreria")
    lib_add.add_argument("video_ids", nargs="*", metavar="videoId")
    lib_add.add_argument("--file", metavar="PATH", help="un videoId per riga")
    lib_add.add_argument("--json", action="store_true")
    lib_add.set_defaults(func=cmds_account.run_library_add)

    lib_remove = library_sub.add_parser("remove", help="togli brani dalla libreria")
    lib_remove.add_argument("video_ids", nargs="*", metavar="videoId")
    lib_remove.add_argument("--file", metavar="PATH", help="un videoId per riga")
    lib_remove.add_argument("--json", action="store_true")
    lib_remove.set_defaults(func=cmds_account.run_library_remove)

    lib_subscribe = library_sub.add_parser("subscribe", help="iscriviti ad artisti (channelId)")
    lib_subscribe.add_argument("channel_ids", nargs="+", metavar="channelId")
    lib_subscribe.add_argument("--json", action="store_true")
    lib_subscribe.set_defaults(func=cmds_account.run_library_subscribe)

    lib_unsubscribe = library_sub.add_parser("unsubscribe", help="disiscriviti da artisti (channelId)")
    lib_unsubscribe.add_argument("channel_ids", nargs="+", metavar="channelId")
    lib_unsubscribe.add_argument("--json", action="store_true")
    lib_unsubscribe.set_defaults(func=cmds_account.run_library_unsubscribe)

    account = sub.add_parser("account", help="dati dell'account YouTube Music")
    account_sub = account.add_subparsers(dest="sub", required=True, metavar="<sottocomando>")
    account_info = account_sub.add_parser("info", help="nome, handle e foto dell'account")
    account_info.add_argument("--json", action="store_true")
    account_info.set_defaults(func=cmds_account.run_account_info)

    history = sub.add_parser("history", help="cosa hai ascoltato")
    history.add_argument("--limit", type=int, default=25)
    history.add_argument("--json", action="store_true")
    history.set_defaults(func=cmds_read.run_history)

    # --- like -----------------------------------------------------------
    for name, help_text in (("like", "metti like (salta i gia piaciuti)"), ("unlike", "togli il like")):
        verb = sub.add_parser(name, help=help_text)
        verb.add_argument("video_ids", nargs="*", metavar="videoId")
        verb.add_argument("--file", metavar="PATH", help="un videoId per riga")
        verb.add_argument("--json", action="store_true")
        verb.set_defaults(func=cmds_like.run_like if name == "like" else cmds_like.run_unlike)

    # --- playlist -------------------------------------------------------
    playlist = sub.add_parser("playlist", help="verbi di playlist")
    pl = playlist.add_subparsers(dest="sub", required=True, metavar="<sottocomando>")

    create = pl.add_parser("create", help="crea una playlist VUOTA")
    create.add_argument("title")
    create.add_argument("--description", default="")
    create.add_argument("--public", action="store_true", help="default: privata")
    create.add_argument("--json", action="store_true")
    create.set_defaults(func=cmds_playlist.run_create)

    add = pl.add_parser("add", help="aggiunge tracce a una playlist")
    add.add_argument("playlist_id")
    add.add_argument("video_ids", nargs="*", metavar="videoId")
    add.add_argument(
        "--file", metavar="PATH", help="un videoId per riga (forma sicura per id che iniziano con -)"
    )
    add.add_argument("--duplicates", action="store_true", help="salta i duplicati invece di fallire")
    add.add_argument("--json", action="store_true")
    add.set_defaults(func=cmds_playlist.run_add)

    remove = pl.add_parser("remove-items", help="toglie tracce da una playlist (ricevuta)")
    remove.add_argument("playlist_id")
    remove.add_argument("video_ids", nargs="*", metavar="videoId")
    remove.add_argument("--file", metavar="PATH", help="un videoId per riga")
    remove.set_defaults(func=cmds_playlist.run_remove_items)

    edit = pl.add_parser("edit", help="cambia titolo, descrizione o privacy")
    edit.add_argument("playlist_id")
    edit.add_argument("--title")
    edit.add_argument("--description")
    edit.add_argument("--privacy", choices=[p for p in cmds_playlist.PRIVACY])
    edit.add_argument("--json", action="store_true")
    edit.set_defaults(func=cmds_playlist.run_edit)

    delete = pl.add_parser("delete", help="cancella una playlist (ricevuta)")
    delete.add_argument("playlist_id")
    delete.add_argument("--json", action="store_true")
    delete.set_defaults(func=cmds_playlist.run_delete)

    list_pl = pl.add_parser("list", help="playlist in libreria")
    list_pl.add_argument("--json", action="store_true")
    list_pl.set_defaults(func=cmds_playlist.run_list)

    show = pl.add_parser("show", help="contenuto di una playlist")
    show.add_argument("playlist_id")
    show.add_argument("--limit", type=int, default=100)
    show.add_argument("--json", action="store_true")
    show.set_defaults(func=cmds_playlist.run_show)

    # --- migrazione -----------------------------------------------------
    migrate = sub.add_parser(
        "migrate", help="CSV Exportify -> YouTube Music (dry-run di default)"
    )
    migrate.add_argument("csv", nargs="?", help="un CSV Exportify")
    migrate.add_argument("--all", action="store_true", help="tutti i CSV in .data/export")
    migrate.add_argument("--apply", action="store_true", help="scrivere i like o la playlist (default: no)")
    migrate.add_argument("--detail", action="store_true", help="tutte le righe in attesa, non solo le eccezioni")
    migrate.add_argument("--retry", action="store_true", help="ricerca anche le tracce gia cercate")
    migrate.add_argument("--limit", type=int, default=0, help="solo le prime N righe del CSV")
    migrate.add_argument("--json", action="store_true")
    migrate.add_argument(
        "--to-playlist",
        metavar="NOME",
        help="importa in una playlist (la crea vuota se non esiste); default: mette like",
    )
    migrate.add_argument(
        "--to-playlist-id", metavar="ID", help="importa in una playlist che esiste gia'"
    )
    migrate.add_argument("--public", action="store_true", help="playlist pubblica (default: privata)")
    migrate.add_argument("--description", default="", help="descrizione della playlist nuova")
    migrate.set_defaults(func=cmds_migrate.run)

    # --- decisioni ------------------------------------------------------
    decide = sub.add_parser("decide", help="registra le tue decisioni sui dubbi (non scrive sull'account)")
    decide.add_argument("--group", metavar="GRUPPO", help="motivo: DELTA_DURATA, EXPLICIT_MISMATCH, ...")
    decide.add_argument("--track", metavar="URI", help="una sola traccia, per URI Spotify")
    decide.add_argument("--take", type=int, metavar="N", help="accetta il candidato N")
    decide.add_argument("--videoId", dest="video_id", metavar="ID", help="accetta questo videoId, scelto a mano")
    decide.add_argument("--accept-suggested", action="store_true", help="accetta il suggerimento (anche 'salta')")
    decide.add_argument("--skip", action="store_true", help="non migrare queste tracce")
    decide.add_argument("--json", action="store_true")
    decide.set_defaults(func=cmds_decide.run)

    return parser


def _check_decide_args(args):
    """Le forme di `decide` sono mutuamente esclusive: una decisione, una
    forma sola. La validazione sta qui, non dentro il sottocomando, cosi vale
    per qualunque chiamata e per i test."""
    scelte = [
        nome
        for nome, attivo in (
            ("--videoId", getattr(args, "video_id", None)),
            ("--take", getattr(args, "take", None)),
            ("--skip", getattr(args, "skip", False)),
            ("--accept-suggested", getattr(args, "accept_suggested", False)),
        )
        if attivo
    ]
    if len(scelte) > 1:
        raise YtmError(
            f"errore d'uso: {', '.join(scelte)} sono mutuamente esclusivi: "
            "una decisione, una forma sola",
            EXIT_USAGE,
        )
    video_id = getattr(args, "video_id", None)
    if video_id and len(str(video_id)) != 11:
        raise YtmError(
            f"errore d'uso: --videoId '{video_id}' non sembra un videoId di YouTube "
            "(11 caratteri)",
            EXIT_USAGE,
        )
    if not (args.group or args.track):
        raise YtmError("errore d'uso: serve --group <GRUPPO> oppure --track <uri>", EXIT_USAGE)


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if getattr(args, "cmd", "") == "migrate" and not args.csv and not args.all:
        parser.error("migrate: serve un CSV oppure --all")
    try:
        if getattr(args, "cmd", "") == "decide":
            _check_decide_args(args)
        return args.func(args) or EXIT_OK
    except YtmError as exc:
        out.err("")
        out.err(f"ytm: {exc.message}")
        if exc.hint:
            out.err("")
            out.err(exc.hint)
        return exc.code
    except KeyboardInterrupt:
        out.err("")
        out.err("interrotto. Lo stato e gia scritto: rilancia lo stesso comando per riprendere.")
        return EXIT_GATED


if __name__ == "__main__":
    sys.exit(main())