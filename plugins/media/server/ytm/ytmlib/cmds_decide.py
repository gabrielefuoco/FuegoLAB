"""`ytm decide` — le risposte dell'utente, scritte come righe `decision`.

Non tocca MAI l'account: legge lo stato, scrive una riga per traccia, esce.
Nessuna chiamata di rete, nessuna sessione, nessun `ytm auth` implicito. Serve
a chiudere il cerchio: `migrate` mette in coda i dubbi, `decide` registra cosa
hai deciso, `migrate --apply` scrive solo quello che e deciso.

Le forme sono pensate per essere scriptabili, non per essere comode al mouse:

    ytm decide --group EXPLICIT_MISMATCH --accept-suggested
    ytm decide --group SUSPECT_KEYWORD --skip
    ytm decide --group DELTA_DURATA --take 2
    ytm decide --track spotify:track:XXXX --take 3

Il suggerimento del sistema puo essere anche `skip`: accettarlo significa non
migrare quella traccia, non "prendi il candidato 1". Sono due risposte diverse.
"""

from __future__ import annotations

from . import out
from .errors import EXIT_USAGE, YtmError
from .state import GROUPS, Chronicle, group_of


def _target_rows(state: Chronicle, args) -> list[dict]:
    groups = state.groups()
    if args.group:
        if args.video_id:
            raise YtmError(
                "errore d'uso: --videoId e' una scelta per una traccia sola, non per un gruppo",
                EXIT_USAGE,
            )
        if args.group not in GROUPS:
            raise YtmError(
                f"errore d'uso: --group deve essere uno di {', '.join(sorted(GROUPS))}", EXIT_USAGE
            )
        return groups.get(args.group, [])
    if args.track:
        if args.track in state.decisions:
            raise YtmError(
                f"{args.track} ha gia una decisione ({state.decisions[args.track].get('action')})",
                EXIT_USAGE,
            )
        row = state.match_row(args.track)
        if row is None:
            if not args.video_id:
                raise YtmError(
                    f"errore d'uso: nessun match per {args.track} nello stato", EXIT_USAGE
                )
            # Con --videoId la traccia puo non essere mai stata cercata: e'
            # proprio il caso di un brano trovato a mano. Si registra lo stesso.
            return [{"uri": args.track, "title": "", "artist": "", "candidates": []}]
        return [row]
    raise YtmError("errore d'uso: serve --group <GRUPPO> oppure --track <uri>", EXIT_USAGE)


def _one(state: Chronicle, row: dict, args) -> tuple[dict | None, str | None]:
    """(decisione da scrivere, motivo per cui questa traccia resta in attesa)."""
    candidates = row.get("candidates") or []

    # Candidato scelto a mano. Vale anche quando la traccia non ha candidati:
    # e' il caso di un brano che il matching non ha trovato e che l'utente ha
    # cercato per conto suo. Non passa dai candidati, quindi non puo' sbagliare
    # indice, e non pretende che quei candidati esistano.
    if args.video_id:
        return (
            state.append_decision(
                row["uri"],
                "accept",
                args.video_id,
                motivo="videoId scelto a mano",
                gruppo=group_of(row) if row.get("reason") else None,
            ),
            None,
        )

    if args.skip:
        return state.append_decision(row["uri"], "skip", None, motivo="scelta dell'utente: salta"), None

    if args.accept_suggested:
        suggestion = row.get("suggestion") or {}
        if suggestion.get("action") == "skip":
            return (
                state.append_decision(
                    row["uri"], "skip", None, motivo="suggerimento del sistema: nessun candidato passa i cancelli"
                ),
                None,
            )
        video_id = suggestion.get("videoId")
        if not video_id:
            return None, "il suggerimento non punta a nessun candidato"
        return state.append_decision(row["uri"], "accept", video_id, motivo="suggerimento del sistema"), None

    if args.take:
        index = args.take - 1
        if index < 0 or index >= len(candidates):
            return None, f"non c'e il candidato {args.take} (ne ha {len(candidates)})"
        candidate = candidates[index]
        return (
            state.append_decision(
                row["uri"],
                "accept",
                candidate.get("videoId"),
                motivo=f"candidato {args.take}",
                gruppo=group_of(row),
            ),
            None,
        )

    raise YtmError("errore d'uso: serve --accept-suggested, --take N oppure --skip", EXIT_USAGE)


def run(args) -> int:
    state = Chronicle()
    rows = _target_rows(state, args)
    if not rows:
        out.out("niente da decidere: nessuna traccia in attesa con questi filtri.")
        _receipt(state, args, 0, [], [])
        return 0

    written, left = [], []
    for row in rows:
        decision, why = _one(state, row, args)
        if decision is None:
            left.append({"titolo": row.get("title"), "motivo": why})
            continue
        written.append(decision)
        out.out(f"  {row.get('title')} - {row.get('artist')}  -> {decision['action']} {decision.get('videoId') or ''}")

    _receipt(state, args, len(written), left, rows)
    return 0


def _receipt(state: Chronicle, args, written: int, left: list, rows: list) -> None:
    counts = state.counts()
    if args.json:
        out.emit_json(
            {
                "decisioni_scritte": written,
                "filtro": {"gruppo": args.group, "track": args.track},
                "non_decise": left,
                "in_attesa_per_gruppo": {g: len(v) for g, v in state.groups().items()},
                "in_attesa_totali": counts["pending"],
                "match": counts["match"],
                "scritture_riuscite": counts["write_ok"],
            }
        )
        return
    out.out("")
    out.title("ricevuta - decisioni")
    out.kv("decisioni scritte", written)
    out.kv("filtro", f"gruppo={args.group}" if args.group else f"traccia={args.track}")
    if left:
        out.kv("lasciate in attesa", len(left))
        for item in left[:10]:
            out.out(f"    {item['titolo']}: {item['motivo']}")
    remaining = state.groups()
    if remaining:
        out.kv("in attesa ora, per gruppo", ", ".join(f"{g}={len(v)}" for g, v in sorted(remaining.items())))
    out.kv("in attesa totale", counts["pending"])
    if written:
        out.out("")
        out.out("Nessuna scrittura sull'account. Per applicare le decisioni:")
        out.out("  ytm migrate <csv> --apply")