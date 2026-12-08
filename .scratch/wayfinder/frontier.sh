#!/usr/bin/env bash
# Stampa la frontiera: ticket aperti, non assegnati, con tutti i blocked_by chiusi.
# Uso: bash .scratch/wayfinder/frontier.sh [M0|M1|M2]
set -uo pipefail
cd "$(dirname "$0")/../.." || exit 1
TICKETS=".scratch/wayfinder/tickets"
ONLY_MILESTONE="${1:-}"

field() { # file campo -> valore (solo frontmatter, valori scalari)
  awk -v f="$2" '
    NR==1 && $0!="---" {exit}
    NR>1 && $0=="---" {exit}
    $0 ~ "^"f":" {sub("^"f":[[:space:]]*",""); gsub(/^"|"$/,""); print; exit}
  ' "$1"
}

list_field() { # file campo -> elementi di un array inline [a, b]
  local raw
  raw=$(field "$1" "$2")
  raw=${raw#[}; raw=${raw%]}
  printf '%s\n' "$raw" | tr ',' '\n' | tr -d ' "[]' | sed '/^$/d'
}

closed_ids=""
for f in "$TICKETS"/*.md; do
  if [ "$(field "$f" status)" = "closed" ]; then
    closed_ids="$closed_ids $(field "$f" id)"
  fi
done

printf '%-4s %-10s %-8s %s\n' ID TIPO MILESTONE TITOLO
printf '%s\n' '------------------------------------------------------------------'

for f in "$TICKETS"/*.md; do
  [ "$(field "$f" status)" = "open" ] || continue
  [ "$(field "$f" assignee)" = "null" ] || continue
  if [ -n "$ONLY_MILESTONE" ]; then
    [ "$(field "$f" milestone)" = "$ONLY_MILESTONE" ] || continue
  fi
  blocked=0
  deps=$(list_field "$f" blocked_by)
  for dep in $deps; do
    case " $closed_ids " in
      *" $dep "*) : ;;
      *) blocked=1 ;;
    esac
  done
  [ "$blocked" -eq 0 ] || continue
  label=$(field "$f" label); label=${label#wayfinder:}
  printf '%-4s %-10s %-8s %s\n' "$(field "$f" id)" "$label" "$(field "$f" milestone)" "$(field "$f" title)"
done
