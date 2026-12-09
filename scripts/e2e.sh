#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${BASE_URL:-http://127.0.0.1:3000}"
BASE_URL="${BASE_URL%/}"
INVITE_CODE="${INVITE_CODE:-codice-invito-almeno-12-caratteri}"
E2E_EMAIL="${E2E_EMAIL:-e2e-$(date +%s)-$$@example.com}"
E2E_PASSWORD="${E2E_PASSWORD:-e2e-password-12345}"
E2E_NAME="${E2E_NAME:-E2E Tester}"
E2E_PROMPT="${E2E_PROMPT:-Ho letto Solaris di Stanislaw Lem, voto 9}"

TMP_DIR="$(mktemp -d)"
COOKIE_JAR="$TMP_DIR/cookies.txt"
SSE_OUT="$TMP_DIR/sse.txt"

cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

json_eval() {
  local expr="$1"
  if command -v bun >/dev/null 2>&1; then
    bun -e "const fs = require('fs'); const data = JSON.parse(fs.readFileSync(0, 'utf8')); $expr"
  elif command -v node >/dev/null 2>&1; then
    node -e "const fs = require('fs'); const data = JSON.parse(fs.readFileSync(0, 'utf8')); $expr"
  elif command -v python3 >/dev/null 2>&1; then
    python3 -c "import json, sys; data = json.load(sys.stdin); $expr"
  else
    echo "Errore: serve bun, node o python3 per parsare JSON in e2e.sh" >&2
    exit 1
  fi
}

echo "[1/7] Healthcheck $BASE_URL/api/health"
HEALTH=$(curl -fsS "$BASE_URL/api/health")
echo "  -> $HEALTH"

echo "[2/7] Signup / Login ($E2E_EMAIL)"
SIGNUP_STATUS=$(curl -sS -o "$TMP_DIR/auth.json" -w "%{http_code}" \
  -X POST "$BASE_URL/api/auth/sign-up/email" \
  -H "Content-Type: application/json" \
  -H "Origin: $BASE_URL" \
  -H "x-invite-code: $INVITE_CODE" \
  -c "$COOKIE_JAR" \
  -d "{\"email\":\"$E2E_EMAIL\",\"password\":\"$E2E_PASSWORD\",\"name\":\"$E2E_NAME\"}")

if [ "$SIGNUP_STATUS" != "200" ]; then
  echo "  signup HTTP $SIGNUP_STATUS, tento sign-in..."
  SIGNIN_STATUS=$(curl -sS -o "$TMP_DIR/auth.json" -w "%{http_code}" \
    -X POST "$BASE_URL/api/auth/sign-in/email" \
    -H "Content-Type: application/json" \
    -H "Origin: $BASE_URL" \
    -c "$COOKIE_JAR" \
    -d "{\"email\":\"$E2E_EMAIL\",\"password\":\"$E2E_PASSWORD\"}")
  if [ "$SIGNIN_STATUS" != "200" ]; then
    echo "Auth fallita (signup=$SIGNUP_STATUS, signin=$SIGNIN_STATUS):" >&2
    cat "$TMP_DIR/auth.json" >&2
    exit 1
  fi
fi

echo "[3/7] Crea chat apps/books"
CHAT_JSON=$(curl -fsS -b "$COOKIE_JAR" \
  -X POST "$BASE_URL/api/apps/books/chats" \
  -H "Content-Type: application/json" \
  -d '{"agentId":"librarian"}')
CHAT_ID=$(printf '%s' "$CHAT_JSON" | json_eval 'if (!data.id) process.exit(1); console.log(data.id);')
echo "  -> chatId=$CHAT_ID"

echo "[4/7] Invia messaggio e attendi SSE turn_end"
curl -fsS -N -b "$COOKIE_JAR" \
  -X POST "$BASE_URL/api/chats/$CHAT_ID/messages" \
  -H "Content-Type: application/json" \
  -d "{\"content\":\"$E2E_PROMPT\"}" > "$SSE_OUT"

grep -q "^event: turn_start" "$SSE_OUT" || { echo "Manca event: turn_start nell'SSE" >&2; cat "$SSE_OUT" >&2; exit 1; }
grep -q "^event: turn_end" "$SSE_OUT" || { echo "Manca event: turn_end nell'SSE" >&2; cat "$SSE_OUT" >&2; exit 1; }
echo "  -> turn_start e turn_end ricevuti"

echo "[5/7] Leggi pending_actions da GET /api/chats/$CHAT_ID/messages"
MESSAGES_JSON=$(curl -fsS -b "$COOKIE_JAR" "$BASE_URL/api/chats/$CHAT_ID/messages")
ACTION_ID=$(printf '%s' "$MESSAGES_JSON" | json_eval '
  const pending = (data.actions || []).find(a => a.status === "pending");
  if (!pending) { console.error("Nessuna pending_action trovata"); process.exit(1); }
  console.log(pending.id);
')
CONFIRM_BODY=$(printf '%s' "$MESSAGES_JSON" | json_eval '
  const pending = (data.actions || []).find(a => a.status === "pending");
  console.log(JSON.stringify({ payload: pending.payload }));
')
echo "  -> actionId=$ACTION_ID"

echo "[6/7] Conferma azione HITL"
CONFIRM_JSON=$(curl -fsS -b "$COOKIE_JAR" \
  -X POST "$BASE_URL/api/actions/$ACTION_ID/confirm" \
  -H "Content-Type: application/json" \
  -d "$CONFIRM_BODY")
BOOK_ID=$(printf '%s' "$CONFIRM_JSON" | json_eval '
  if (data.status !== "confirmed") { console.error("Status non confirmed:", data.status); process.exit(1); }
  console.log(data.result && data.result.bookId ? data.result.bookId : "");
')
echo "  -> confirmed (bookId=$BOOK_ID)"

echo "[7/7] Verifica libro nella libreria GET /api/books"
LIBRARY_JSON=$(curl -fsS -b "$COOKIE_JAR" "$BASE_URL/api/books")
COVER_URL=$(printf '%s' "$LIBRARY_JSON" | json_eval "
  if (!Array.isArray(data) || data.length === 0) { console.error('Libreria vuota'); process.exit(1); }
  const found = '$BOOK_ID' ? data.find(b => b.id === '$BOOK_ID') : data[0];
  if (!found) { console.error('Libro confermato non trovato in /api/books'); process.exit(1); }
  console.log(found.coverUrl || '');
")

if [ -n "$COVER_URL" ]; then
  COVER_STATUS=$(curl -sS -o /dev/null -w "%{http_code}" -b "$COOKIE_JAR" "$BASE_URL$COVER_URL")
  echo "  -> cover $COVER_URL HTTP $COVER_STATUS"
  [ "$COVER_STATUS" = "200" ] || { echo "Cover non servita (HTTP $COVER_STATUS)" >&2; exit 1; }
fi

echo "E2E PASS: flusso completo login -> chat -> turn_end -> pending_actions -> confirm -> /api/books verificato su $BASE_URL"
