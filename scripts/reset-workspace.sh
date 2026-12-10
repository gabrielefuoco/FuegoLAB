#!/usr/bin/env bash
# Svuota le installazioni di un workspace (lib, bin, node_modules, cache) senza toccare
# note, script e output dell'utente.
#
#   ./scripts/reset-workspace.sh <userId> <agentId>
set -euo pipefail

DATA_DIR="${DATA_DIR:-$(cd "$(dirname "$0")/.." && pwd)/data}"
USER_ID="${1:?serve lo userId}"
AGENT_ID="${2:?serve l'agentId}"

WS="$DATA_DIR/workspaces/$USER_ID/$AGENT_ID"
if [ ! -d "$WS" ]; then
  echo "Workspace inesistente: $WS" >&2
  exit 1
fi

echo "Prima: $(du -sh "$WS" | cut -f1)"
for dir in lib bin node_modules .local .cache; do
  rm -rf "${WS:?}/$dir"
done
echo "Dopo:  $(du -sh "$WS" | cut -f1)"
