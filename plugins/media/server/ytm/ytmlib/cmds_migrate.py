"""`ytm migrate` — CSV Exportify -> match -> report -> scritture.

Dry-run di default: senza `--apply` non scrive niente sull'account, solo lo
stato locale (le righe `match`, che sono il lavoro di ricerca e si rifanno
gratis). Con `--apply` scrive i like.

Tre regole che vengono dalla decisione di progetto e non si cambiano:

1. **La realta' vince sul file.** Prima di scrivere, `get_liked_songs()` dice
   cosa e gia piaciuto: quei brani si saltano. I 28 like gia presenti non si
   rifanno.
2. **Non si toglie mai.** Nel percorso di migrazione non esiste un `unlike`:
   un brano piaciuto che non e nei CSV e una scelta dell'utente, non un errore.
3. **Si scrive solo cio che e deciso.** Un match `matched` e gia deciso. Un
   dubbio senza riga `decision` resta `pending` e non viene scritto: le
   scritture sono ripartibili una per una, e riprendono da sole.

Il ritmo arriva da config.py (letture 1.0-1.5s, scritture 2.5-3.5s, jitter
sempre). Lo stato e gia il checkpoint: nessun file separato.
"""

from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path

from . import config, matching, out
from .client import CircuitOpen, Ytm
from .errors import EXIT_GATED, EXIT_SESSION, EXIT_USAGE, YtmError
from .ids import clean_id, partition
from .state import MATCHED, Chronicle, group_of

MATCH_NOTES = {
    "DELTA_DURATA": "fuori soglia (4-10s)",
    "EXPLICIT_MISMATCH": "flag explicit diverso",
    "SUSPECT_KEYWORD": "parola di versione nel titolo",
    "TYPE_OMV": "videoclip invece di Art Track",
    "TYPE_UGC": "video caricato da un utente",
    "TITLE_MISMATCH": "titolo non abbastanza simile",
    "DATI_INCOMPLETI": "la ricerca ha restituito un candidato senza artisti",
    "NO_CANDIDATE": "nessun candidato plausibile",
}


def _csv_files(args) -> list[Path]:
    if args.csv:
        paths = [Path(args.csv)]
        for path in paths:
            if not path.exists():
                raise YtmError(f"errore d'uso: file CSV non trovato: {path}", EXIT_USAGE)
        return paths
    if not config.EXPORT_DIR.is_dir():
        raise YtmError(
            f"errore d'uso: nessuna cartella export in {config.relative(config.EXPORT_DIR)}; "
            "passa un CSV esplicito: ytm migrate percorso/del.csv",
            EXIT_USAGE,
        )
    files = sorted(p for p in config.EXPORT_DIR.glob("*.csv"))
    if not files:
        raise YtmError(f"errore d'uso: nessun CSV in {config.relative(config.EXPORT_DIR)}", EXIT_USAGE)
    return files


def _match_pending(state: Chronicle, rows: list[dict], args) -> tuple[list[dict], list[dict]]:
    """Quali tracce cercano, e quale stato era gia noto."""
    todo, known = [], []
    for row in rows:
        prior = state.match_row(row["uri"])
        if prior and not args.retry:
            known.append(prior)
            continue
        todo.append(row)
    return todo, known


def _do_match(client: Ytm, state: Chronicle, src: str, rows: list[dict]) -> list[dict]:
    """Una ricerca per traccia, poi i cinque cancelli. Niente scritture."""
    out_rows = []
    for index, row in enumerate(rows, 1):
        query = matching.query_for(row)
        tried = [query]
        try:
            raw = client.call(
                "search", query, filter="songs", limit=config.SEARCH_CANDIDATES, kind="read"
            )
        except YtmError as exc:
            if exc.soft:  # brano sparito: si registra e si va avanti
                out.out(f"[{index}/{len(rows)}] {row['title']}: {exc.message}")
                continue
            raise
        # search(limit=N) restituisce comunque una pagina intera: il taglio e qui.
        results = raw[: config.SEARCH_CANDIDATES]
        outcome = matching.evaluate(row, results)

        # Dati artistici mancanti: la ricerca ha risposto in una forma che
        # ytmusicapi non sa leggere. Non e' una prova che il brano non ci sia,
        # quindi si rifa la ricerca UNA volta (con la sua pausa) prima di
        # scrivere un negativo che resta per sempre.
        if matching.inconclusive(outcome):
            try:
                raw2 = client.call(
                    "search", query, filter="songs", limit=config.SEARCH_CANDIDATES, kind="read"
                )
                retry = matching.evaluate(row, raw2[: config.SEARCH_CANDIDATES])
            except YtmError as exc:
                if not exc.soft:
                    raise
                retry = None
            if retry is not None and not matching.inconclusive(retry):
                outcome, results = retry, raw2[: config.SEARCH_CANDIDATES]
                tried.append(query + " (ripetuta)")
                out.out(f"[{index}/{len(rows)}] {row['title']}: ricerca ripetuta, i dati c'erano")

        match = matching.match_row(src, row, outcome, tried)
        state.append_match(**match)
        out_rows.append(match)
        flag = outcome["verdict"]
        if index % 25 == 0 or flag != MATCHED:
            out.out(
                f"[{index}/{len(rows)}] {flag:<11} {row['title']} - {row['artist']}"
                + (f"  ({outcome['reason']})" if outcome.get("reason") else "")
            )
    return out_rows


def _plan(
    state: Chronicle,
    matches: list[dict],
    already_present: set[str],
    op: str = "like",
    playlist: str | None = None,
    order: dict[str, int] | None = None,
) -> dict:
    """Cosa succederebbe con --apply, senza farlo succedere.

    `already_present` e l'insieme dei videoId GIA' PRESENTI NELLA DESTINAZIONE,
    ed e l'unica cosa che conta:

    - destinazione like: i like dell'account, letti con `get_liked_songs()`;
    - destinazione playlist: i videoId dentro QUELLA playlist, letti con
      `get_playlist()`.

    Essere piaciuti non significa essere dentro una playlist: se il controllo
    sbaglia porta, `--to-playlist` salta i brani gia' passati dal primo incarico e
    la playlist nasce monca senza che nessuno se ne accorga. Per quello la
    cronaca si consulta con la stessa destinazione: `op` e `playlist`.
    """
    to_write, skipped_liked, pending, skipped_by_decision = [], [], [], []
    for match in matches:
        uri = match["uri"]
        if match.get("verdict") == MATCHED:
            video_id, why = match.get("videoId"), "match"
        else:
            decision = state.decision(uri)
            if not decision:
                pending.append(match)
                continue
            if decision.get("action") == "skip":
                # Bucket esplicito: senza questo il conto del riepilogo non
                # torna, perche una traccia saltata non finisce da nessuna parte.
                skipped_by_decision.append(match)
                continue
            video_id, why = decision.get("videoId"), "decisione umana"
        if not video_id:
            pending.append(match)
            continue
        if op == "like":
            already = video_id in already_present or state.written_ok(uri)
        else:
            already = video_id in already_present or state.written_ok(
                uri, op="add", playlist=playlist
            )
        if already:
            skipped_liked.append(match)
            continue
        to_write.append({**match, "write_videoId": video_id, "write_why": why})

    if order is not None:
        # L'ordine della playlist e quello del CSV, non quello in cui le
        # tracce sono state cercate o decise.
        to_write.sort(key=lambda m: order.get(m["uri"], len(order)))
    return {
        "to_write": to_write,
        "gia_piaciuti": skipped_liked,
        "pending": pending,
        "saltate": skipped_by_decision,
    }


def _report_path(src: str, apply: bool) -> Path:
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    suffix = "apply" if apply else "dryrun"
    safe = "".join(c if c.isalnum() or c in "-_" else "_" for c in Path(src).stem)[:40]
    return config.RUNS_DIR / f"{stamp}-{safe}-{suffix}.json"


def _read_pace() -> float:
    """Secondi medi fra due letture, presi dalla configurazione (non un numero
    scritto a mano: se il pacing cambia, la stima cambia con lui)."""
    low, high = config.PACING_READ_S
    return (low + high) / 2


def _write_pace() -> float:
    low, high = config.PACING_WRITE_S
    return (low + high) / 2


def run(args) -> int:
    state = Chronicle()
    client = Ytm()
    all_matches: list[dict] = []
    per_source = []
    order: dict[str, int] = {}

    for path in _csv_files(args):
        src = path.name
        rows = matching.read_csv(path)
        if args.limit:
            rows = rows[: args.limit]
        # L'ordine del CSV e l'ordine della playlist: va fissato qui, prima che
        # le tracce gia' cercate e quelle da cercare vengano mescolate.
        for position, row in enumerate(rows):
            order.setdefault(row["uri"], len(order))
        out.title(f"{src} - {len(rows)} righe")
        todo, known = _match_pending(state, rows, args)
        done = len(known)
        fresh: list[dict] = []
        if todo:
            out.out(f"{done} tracce gia cercate in un giro precedente, {len(todo)} da cercare")
            out.out(f"stima: ~{len(todo) * _read_pace() / 60:.1f} minuti di ricerca con le pause di config.py")
            fresh = _do_match(client, state, src, todo)
        matches = known + fresh
        all_matches.extend(matches)
        per_source.append({"src": src, "righe": len(rows), "match": len(matches)})

    # Nessuna destinazione = percorso like, quello gia' collaudato: non lo tocco.
    dest = _resolve_destination(client, args, per_source[0]["src"] if per_source else "")
    playlist_mode = dest is not None
    already_present: set[str] = set()
    if playlist_mode:
        op, playlist_id = "add", (dest or {}).get("playlistId")
        already_present = set(dest.get("contenuto") or [])
    else:
        op, playlist_id = "like", None
        liked = client.call("get_liked_songs", limit=1000, kind="read")
        already_present = {t.get("videoId") for t in liked.get("tracks", [])}

    plan = _plan(state, all_matches, already_present, op=op, playlist=playlist_id, order=order)

    written_rows: list[dict] = []
    exit_code = 0
    if args.apply and playlist_mode:
        written_rows, exit_code = _apply_to_playlist(client, state, dest, plan["to_write"])
    elif args.apply:
        written_rows, exit_code = _apply(client, state, plan["to_write"])
    elif playlist_mode:
        out.out("")
        if dest.get("da_creare"):
            out.out(f"dry-run: la playlist '{dest['title']}' verrebbe creata (vuota) e popolata.")
        else:
            out.out(f"dry-run: le tracce andrebbero in '{dest['title']}' ({dest['playlistId']}).")
        out.out(
            f"  {len(plan['to_write'])} tracce, ~{max(1, -(-len(plan['to_write']) // config.PLAYLIST_BATCH))}"
            f" chiamate, nessuna scrittura sull'account."
        )
    else:
        out.out("")
        out.out("dry-run: nessuna scrittura sull'account. Per scrivere: ytm migrate ... --apply")

    payload = {
        "dry_run": not args.apply,
        "modalita": "playlist" if playlist_mode else "like",
        "destinazione": dest,
        "generato_il": datetime.now().isoformat(timespec="seconds"),
        "fonti": per_source,
        "conteggi": _counts(plan, state, len(already_present) if not playlist_mode else 0),
        "gruppi": _groups_summary(state, plan["pending"]),
        "da_scrivere": [
            {
                "uri": m["uri"],
                "titolo": m["title"],
                "artista": m["artist"],
                "videoId": m["write_videoId"],
                "perche": m["write_why"],
                "url": f"https://music.youtube.com/watch?v={m['write_videoId']}",
            }
            for m in plan["to_write"]
        ],
        "scritte": written_rows,
        "eccezioni_n": len(_exceptions(plan["pending"])),
        "in_attesa": _pending_detail(plan["pending"]) if args.detail else _exceptions(plan["pending"]),
    }
    report = _report_path(per_source[0]["src"] if per_source else "report", args.apply)
    report.parent.mkdir(parents=True, exist_ok=True)
    report.write_text(json.dumps(payload, indent=2, ensure_ascii=False, default=str), encoding="utf-8")

    if args.json:
        out.emit_json(payload)
    else:
        _print_summary(payload, state, args, report)
    return exit_code


def _resolve_destination(client: Ytm, args, src: str) -> dict | None:
    """Dove scrivere: None = percorso like (quello di sempre), altrimenti la
    playlist di destinazione.

    `--to-playlist <nome>` riusa una playlist omonima se esiste, altrimenti ne
    crea una NUOVA e VUOTA: passare `video_ids` a `create_playlist` non
    propaga la playlist al client web (issue #19 di ytmusicapi).
    """
    if not args.to_playlist and not args.to_playlist_id:
        return None

    if args.to_playlist and args.to_playlist_id:
        raise YtmError(
            "errore d'uso: --to-playlist e --to-playlist-id sono mutuamente esclusivi", EXIT_USAGE
        )
    if args.to_playlist_id and (args.public or args.description):
        raise YtmError(
            "errore d'uso: --public e --description valgono solo per una playlist nuova, "
            "non per --to-playlist-id",
            EXIT_USAGE,
        )

    if args.to_playlist_id:
        playlist = client.call("get_playlist", args.to_playlist_id, limit=None, kind="read")
        return {
            "playlistId": args.to_playlist_id,
            "title": playlist.get("title"),
            "creata": False,
            "privacy": playlist.get("privacy"),
            # Cosa c'e' DENTRO: e questo, e non i like, che dice se una traccia
            # va aggiunta o e gia' li'.
            "contenuto": [t.get("videoId") for t in playlist.get("tracks", [])],
        }

    title = args.to_playlist
    library = client.call("get_library_playlists", limit=None, kind="read")
    existing = next((p for p in library if p.get("title") == title), None)
    if existing:
        playlist = client.call("get_playlist", existing["playlistId"], limit=None, kind="read")
        return {
            "playlistId": existing["playlistId"],
            "title": title,
            "creata": False,
            "owned": existing.get("owned", True),
            "privacy": playlist.get("privacy"),
            "contenuto": [t.get("videoId") for t in playlist.get("tracks", [])],
        }
    if not args.apply:
        # In dry-run la playlist non si crea: si dice solo che la creerebbe.
        return {"playlistId": None, "title": title, "creata": False, "da_creare": True, "contenuto": []}

    created = client.call(
        "create_playlist",
        title,
        args.description or f"Importata da Spotify ({Path(src).stem})",
        privacy_status="PUBLIC" if args.public else "PRIVATE",
        kind="write",
    )
    out.out(f"playlist creata (vuota, per scelta): {title} -> {created}")
    # appena creata e vuota per definizione: nessuna traccia va saltata
    return {
        "playlistId": created,
        "title": title,
        "creata": True,
        "privacy": "PUBLIC" if args.public else "PRIVATE",
        "contenuto": [],
    }


def _apply_to_playlist(
    client: Ytm, state: Chronicle, dest: dict, to_write: list[dict]
) -> tuple[list[dict], int]:
    """Scrive le tracce dentro la playlist, in blocchi da 50, nell'ordine del CSV.

    Una `add_playlist_items` copre 50 tracce: per 84 tracce sono due chiamate, non
    84. Le pause di config.py stanno gia' fra una chiamata e la successiva, quindi
    qui non si aggiunge niente: un'importazione dura secondi, non minuti.

    Ogni traccia lascia una riga `write` con la destinazione dentro, cosi una
    ripresa sa dove era arrivata e quale playlist aveva gia' scritto.
    """
    playlist_id = dest["playlistId"]
    if not playlist_id:
        return [], EXIT_USAGE
    # Ultimo confine prima della rete: TUTTI gli id vengono controllati in un
    # colpo solo, prima di chiamare. Un id non valido fa fallire l'intera
    # richiesta, quindi e meglio accorgersene qui. Ma un id rotto non deve far
    # saltare gli altri 83: va messo da parte con una riga `write` in cronaca,
    # cosi resta visibile e si puo' correggere e rilanciare.
    valid_ids, bad_ids = partition([m["write_videoId"] for m in to_write])
    rows: list[dict] = []
    if bad_ids:
        out.out(f"{len(bad_ids)} videoId non validi, non inviati (11 caratteri richiesti):")
        for video_id in bad_ids[:10]:
            out.out(f"    {video_id!r}")
        if len(bad_ids) > 10:
            out.out(f"    ... altre {len(bad_ids) - 10}")
    keep = set(valid_ids)
    for match in to_write:
        if clean_id(match["write_videoId"]) in keep:
            continue
        state.append_write(
            match["uri"], op="add", video_id=clean_id(match["write_videoId"]), ok=False,
            error="videoId non valido: non e un id di YouTube a 11 caratteri", playlist=playlist_id,
        )
        rows.append({"uri": match["uri"], "ok": False, "errore": "videoId non valido"})
    to_write = [m for m in to_write if clean_id(m["write_videoId"]) in keep]
    total = len(to_write)
    chunks = [
        to_write[i : i + config.PLAYLIST_BATCH] for i in range(0, total, config.PLAYLIST_BATCH)
    ]
    out.title(f"importazione in playlist: {dest['title']} ({playlist_id})")
    out.out(
        f"{total} tracce in {len(chunks)} chiamate "
        f"(blocchi da {config.PLAYLIST_BATCH}): ~{len(chunks) * _write_pace():.0f}s"
    )
    added = failed = len(bad_ids)
    for index, chunk in enumerate(chunks, 1):
        ids = [m["write_videoId"] for m in chunk]
        try:
            # duplicates=True: se una run e interrotta a meta' blocco e rilanciata,
            # il blocco si riscrive senza fallire tutto sul primo duplicato.
            response = client.call(
                "add_playlist_items", playlist_id, ids, duplicates=True, kind="write"
            )
        except YtmError as exc:
            if not exc.soft:
                for match in chunk:
                    state.append_write(
                        match["uri"], op="add", video_id=match["write_videoId"], ok=False,
                        error=exc.message[:200], playlist=playlist_id,
                    )
                    rows.append({"uri": match["uri"], "ok": False, "errore": exc.message[:200]})
                out.out(f"[blocco {index}/{len(chunks)}] FERMO: {exc.message}")
                out.out("")
                out.out(exc.hint or "")
                out.out(f"scritte: {added}. Rilancia lo stesso comando: riprende da qui.")
                return rows, exc.code
            failed += len(chunk)
            for match in chunk:
                state.append_write(
                    match["uri"], op="add", video_id=match["write_videoId"], ok=False,
                    error=exc.message[:160], playlist=playlist_id,
                )
                rows.append({"uri": match["uri"], "ok": False, "errore": exc.message[:160]})
            out.out(f"[blocco {index}/{len(chunks)}] fallito (brano): {exc.message}")
            continue

        status = response.get("status") if isinstance(response, dict) else str(response)
        if status != "STATUS_SUCCEEDED":
            message = f"YT Music ha risposto {status}"
            for match in chunk:
                state.append_write(
                    match["uri"], op="add", video_id=match["write_videoId"], ok=False,
                    error=message, playlist=playlist_id,
                )
                rows.append({"uri": match["uri"], "ok": False, "errore": message})
            failed += len(chunk)
            out.out(f"[blocco {index}/{len(chunks)}] RIFIUTATO: {message}")
            continue

        for position, match in enumerate(chunk):
            state.append_write(
                match["uri"], op="add", video_id=match["write_videoId"], ok=True,
                playlist=playlist_id, blocco=index, posizione=position + 1,
                titolo=match["title"],
            )
            rows.append({"uri": match["uri"], "videoId": match["write_videoId"], "ok": True})
        added += len(chunk)
        out.out(
            f"[blocco {index}/{len(chunks)}] {len(chunk)} tracce aggiunte "
            f"({added}/{total}): {chunk[0]['title']} ... {chunk[-1]['title']}"
        )

    out.out("")
    out.kv("tracce aggiunte", added)
    out.kv("fallite", failed)
    out.kv("playlist", f"{dest['title']} ({playlist_id})")
    out.kv("url", f"https://music.youtube.com/playlist?list={playlist_id}")
    return rows, (0 if not failed else EXIT_GATED)


def _counts(plan: dict, state: Chronicle, liked_on_account: int) -> dict:
    """Il conto deve chiudere: match = da scrivere + gia' presenti + saltate + attesa.

    `piaciuti_sull_account` e il TOTALE dei like gia' presenti sull'account, non
    un sottoinsieme di questo export: i due numeri non vanno confusi, altrimenti
    sembra che manchino trame da sottrarre quando non mancano (vedi `gia_presenti`).
    """
    matches = [
        r
        for rows in [plan["to_write"], plan["gia_piaciuti"], plan["pending"], plan["saltate"]]
        for r in rows
    ]
    by_verdict: dict[str, int] = {}
    for match in matches:
        by_verdict[match["verdict"]] = by_verdict.get(match["verdict"], 0) + 1
    return {
        "match": len(matches),
        "per_verdetto": by_verdict,
        "da_scrivere": len(plan["to_write"]),
        "piaciuti_sull_account": liked_on_account,
        "gia_presenti": len(plan["gia_piaciuti"]),
        "saltate": len(plan["saltate"]),
        "pending": len(plan["pending"]),
        "decide": state.counts()["decision"],
    }


def _groups_summary(state: Chronicle, pending: list[dict]) -> list[dict]:
    grouped: dict[str, list[dict]] = {}
    for match in pending:
        grouped.setdefault(group_of(match), []).append(match)
    summary = []
    for group, rows in sorted(grouped.items(), key=lambda kv: -len(kv[1])):
        suggestion_skip = sum(1 for r in rows if r.get("suggestion", {}).get("action") == "skip")
        summary.append(
            {
                "gruppo": group,
                "cosa": MATCH_NOTES.get(group, ""),
                "quante": len(rows),
                "suggerimento_salta": suggestion_skip,
                "esempi": [
                    {"titolo": r["title"], "artista": r["artist"], "uri": r["uri"]} for r in rows[:3]
                ],
            }
        )
    return summary


def _pending_detail(pending: list[dict]) -> list[dict]:
    """Tutte le tracce in attesa, candidate comprese."""
    return [
        {
            "uri": match["uri"],
            "titolo": match["title"],
            "artista": match["artist"],
            "durata_spotify": round(match["dur_ms"] / 1000) if match.get("dur_ms") else None,
            "gruppo": group_of(match),
            "suggerimento": match.get("suggestion"),
            "candidato_suggerito": match.get("best_index"),
            "candidati": [
                {
                    "n": i + 1,
                    "videoId": c.get("videoId"),
                    "titolo": c.get("title"),
                    "artista": c.get("artists"),
                    "album": c.get("album"),
                    "durata": c.get("duration"),
                    "delta_s": c.get("delta_s"),
                    "tipo": (c.get("videoType") or "").replace("MUSIC_VIDEO_TYPE_", ""),
                    "explicit": c.get("isExplicit"),
                    "motivo": c.get("reason"),
                }
                for i, c in enumerate(match.get("candidates") or [])
            ],
        }
        for match in pending
    ]


def _exceptions(pending: list[dict]) -> list[dict]:
    """Scendono nel dettaglio solo le eccezioni:

    - il suggerimento NON e il candidato 1 (il sistema ha un motivo per scartarlo);
    - oppure lo scarto di durata dice che e un'altra registrazione (>15s): il
      sistema propone di saltare, e una traccia che esiste non sparisce
      dietro un "salta" silenzioso;
    - oppure il suggerimento e `salta` e non c'e nemmeno un candidato valido
      fra cui scegliere a mano con --take.

    Il caso normale - "accetta il candidato 1" o "salta, e i candidati ci sono" -
    resta nel riepilogo per gruppo e non scende, altrimenti il dry-run diventa
    di nuovo una lista di 280 righe.
    """
    rows = []
    for match in pending:
        suggestion = match.get("suggestion") or {}
        candidates = match.get("candidates") or []
        if suggestion.get("action") == "accept":
            if suggestion.get("index") == 1:
                continue  # caso normale: resta nel riepilogo per gruppo
        else:  # skip
            valid = [c for c in candidates if not c.get("reason")]
            scarto = bool(suggestion.get("why") and suggestion.get("candidato"))
            if not scarto and valid:
                continue  # salta, ma i candidati ci sono: resta nel riepilogo
        rows.extend(_pending_detail([match]))
    return rows


def _apply(client: Ytm, state: Chronicle, to_write: list[dict]) -> tuple[list[dict], int]:
    """Il ciclo di scrittura. Ripartibile una per una: ogni tentativo, riuscito o
    no, lascia una riga `write`."""
    valid_ids, bad_ids = partition([m["write_videoId"] for m in to_write])
    rows: list[dict] = []
    if bad_ids:
        out.out(
            f"{len(bad_ids)} videoId non validi, non inviati: "
            f"{', '.join(repr(v) for v in bad_ids[:5])}"
        )
    keep = set(valid_ids)
    for match in to_write:
        if clean_id(match["write_videoId"]) not in keep:
            state.append_write(
                match["uri"], op="like", video_id=clean_id(match["write_videoId"]), ok=False,
                error="videoId non valido: non e un id di YouTube a 11 caratteri",
            )
            rows.append({"uri": match["uri"], "ok": False, "errore": "videoId non valido"})
    to_write = [m for m in to_write if clean_id(m["write_videoId"]) in keep]
    done = failed = 0
    total = len(to_write)
    out.title(f"scrittura di {total} like")
    out.out(f"stima: ~{total * _write_pace() / 60:.1f} minuti con le pause di config.py ({config.PACING_WRITE_S[0]}-{config.PACING_WRITE_S[1]}s fra le scritture)")
    for index, match in enumerate(to_write, 1):
        uri, video_id = match["uri"], match["write_videoId"]
        if state.written_ok(uri):
            continue
        try:
            client.call("rate_song", video_id, "LIKE", kind="write", idempotent=True)
            state.append_write(uri, op="like", video_id=video_id, ok=True, title=match["title"])
            rows.append({"uri": uri, "videoId": video_id, "ok": True})
            done += 1
            out.out(f"[{index}/{total}] like ok: {match['title']} - {match['artist']}")
        except YtmError as exc:
            state.append_write(
                uri,
                op="like",
                video_id=video_id,
                ok=False,
                error=exc.message[:200],
                attempt=config.MAX_RETRIES + 1,
            )
            if exc.soft:  # brano, non sessione: si registra e si va avanti
                failed += 1
                rows.append({"uri": uri, "videoId": video_id, "ok": False, "errore": exc.message[:200]})
                out.out(f"[{index}/{total}] fallito (brano): {match['title']} - {exc.message}")
                continue
            rows.append({"uri": uri, "videoId": video_id, "ok": False, "errore": exc.message[:200]})
            out.out(f"[{index}/{total}] FERMO: {exc.message}")
            out.out("")
            out.out(exc.hint or "")
            out.out(f"scritte: {done}. Fallite: {failed}. Rilancia lo stesso comando quando")
            out.out("puoi: riprende esattamente da qui (lo stato e il checkpoint).")
            return rows, exc.code
    out.out("")
    out.kv("like scritti", done)
    out.kv("non inviati (id non validi)", len(bad_ids))
    out.kv("falliti", failed)
    return rows, (0 if not failed and not bad_ids else EXIT_GATED)


def _print_summary(payload: dict, state: Chronicle, args, report: Path) -> None:
    counts = payload["conteggi"]
    destinazione = payload.get("destinazione")
    cosa = "like" if payload.get("modalita") == "like" else "playlist"
    out.title("riepilogo")
    out.kv("destinazione", f"{cosa}: {destinazione['title']}" if destinazione else "like (nessun --to-playlist)")
    out.kv("match", counts["match"])
    for verdict, n in sorted(counts["per_verdetto"].items()):
        out.kv(f"  {verdict}", n)
    if destinazione and destinazione.get("creata"):
        out.kv("playlist creata", f"{destinazione['playlistId']} ({destinazione.get('privacy', '?')})")
    if counts["piaciuti_sull_account"] or not destinazione:
        out.kv(
            "piaciuti gia' sull'account",
            f"{counts['piaciuti_sull_account']} (il totale: non sono per forza in questo export)",
        )
    out.kv(
        "gia' nella playlist, fra questi match" if destinazione else "gia' piaciuti fra questi match",
        counts["gia_presenti"],
    )
    label = "da aggiungere alla playlist" if destinazione else "da scrivere (con --apply)"
    out.kv(label, counts["da_scrivere"])
    out.kv("saltate da una decisione", counts["saltate"])
    out.kv("in attesa di una decisione", counts["pending"])
    out.kv("decisioni gia prese", counts["decide"])
    out.out("")
    out.out(
        f"  {counts['match']} match = {counts['da_scrivere']} {cosa} + "
        f"{counts['gia_presenti']} gia' presenti + {counts['saltate']} saltate + "
        f"{counts['pending']} in attesa"
    )

    if payload["gruppi"]:
        out.title("in attesa, per gruppo")
        rows = []
        for group in payload["gruppi"]:
            azione = (
                "salta"
                if group["suggerimento_salta"] == group["quante"]
                else f"accetta il consigliato ({group['quante'] - group['suggerimento_salta']}), "
                f"salta ({group['suggerimento_salta']})"
            )
            rows.append([group["gruppo"], str(group["quante"]), group["cosa"], azione])
        out.table(rows, ["gruppo", "n", "cosa", "azione suggerita"])
        out.out("")
        out.out(f"Eccezioni da guardare: {payload['eccezioni_n']} (suggerimento diverso dal")
        out.out("candidato 1, scarto di durata da un'altra registrazione, oppure nessuna")
        out.out("alternativa).")
        out.out("")
        out.out("Come si scende di sotto, e come si decide:")
        source = args.csv or "<csv>"
        out.out(f"  ytm migrate {source} --detail    tutte le righe in attesa")
        out.out(f"  ytm migrate {source} --json      tutto, per l'agente")
        first = payload["gruppi"][0]["gruppo"]
        out.out(f"  ytm decide --group {first} --accept-suggested")
        out.out(f"  ytm decide --group {first} --take 2")
        out.out(f"  ytm decide --group {first} --skip")

    if payload["in_attesa"] and not args.detail:
        out.title("eccezioni (le uniche che scendono in dettaglio)")
        out.out("Sono tre i casi che scendono: il suggerimento non e il candidato 1, lo")
        out.out("scarto di durata dice che e' un'altra registrazione, oppure non c'e")
        out.out("nessuna alternativa. Le altre stanno nel riepilogo qui sopra.")
        out.out()
        for item in payload["in_attesa"][:40]:
            suggestion = item["suggerimento"]
            if suggestion.get("action") == "skip":
                what = "salta"
            else:
                what = f"accetta candidato {suggestion.get('index')}"
            out.out(f"  {item['titolo']} - {item['artista']}  [{item['gruppo']}] -> {what}")
            for candidate in item["candidati"][:3]:
                mark = "*" if candidate["n"] == item["candidato_suggerito"] else " "
                out.out(
                    f"    {mark}{candidate['n']}. {candidate['titolo']} - {candidate['artista']}"
                    f"  {candidate['durata']} (dT {candidate['delta_s']}s) {candidate['tipo']}"
                    f" {'[E]' if candidate['explicit'] else '[clean]'}"
                    + (f"  <- {candidate['motivo']}" if candidate["motivo"] else "")
                )
        if len(payload["in_attesa"]) > 40:
            out.out(f"  ... altre {len(payload['in_attesa']) - 40} (vedi --detail o --json)")
    elif payload["in_attesa"]:
        out.title("tutte le tracce in attesa (--detail)")
        for item in payload["in_attesa"]:
            suggestion = item["suggerimento"]
            what = "salta" if suggestion.get("action") == "skip" else f"accetta candidato {suggestion.get('index')}"
            out.out(f"  {item['uri']}  {item['titolo']} - {item['artista']}  [{item['gruppo']}] -> {what}")

    out.out("")
    out.kv("report completo", config.relative(report))
    if not args.apply:
        out.out("niente e stato scritto sull'account")