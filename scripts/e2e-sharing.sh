#!/usr/bin/env bash
# E2E "condivisione" (ticket 180): due membri sullo stesso viaggio, isolamento e HITL.
#
# Modello: scripts/e2e.sh. Percorre la storia del ticket contro un server vero (o contro il
# finto `bun run server/scripts/e2e-sharing-fake-server.ts`, che monta auth + Core + plugin
# Viaggi con un Pianificatore finto: nessuna chiave LLM, nessuna rete).
#
#   1. A registrato crea l'istanza «Cracovia con Marco» dall'app Viaggi;
#   2. A aggiunge B (già registrato); B vede l'istanza in GET /api/v1/instances?app=trips;
#   3. A e B scrivono nella stessa chat: ogni bolla porta il suo autore (nome + avatar);
#   4. A chiede «aggiungi una tappa a Roma»: il Pianificatore propone, B conferma, la
#      tappa è visibile a entrambi e la card dice proposto da A · confermato da B;
#   5. B non può cancellare l'istanza né togliere A (403); C non vede nulla e non può
#      indovinare gli id (404);
#   6. A toglie B: per B spariscono istanza, chat, giorni, tappe e file.
set -euo pipefail

BASE_URL="${BASE_URL:-http://127.0.0.1:3000}"
BASE_URL="${BASE_URL%/}"
INVITE_CODE="${INVITE_CODE:-codice-invito-almeno-12-caratteri}"
STAMP="$(date +%s)-$$"
E2E_PASSWORD="${E2E_PASSWORD:-e2e-password-12345}"

A_EMAIL="${A_EMAIL:-e2e-alice-$STAMP@example.com}"
A_NAME="${A_NAME:-Alice E2E}"
B_EMAIL="${B_EMAIL:-e2e-bob-$STAMP@example.com}"
B_NAME="${B_NAME:-Bob E2E}"
C_EMAIL="${C_EMAIL:-e2e-carla-$STAMP@example.com}"
C_NAME="${C_NAME:-Carla E2E}"

TMP_DIR="$(mktemp -d)"
JA="$TMP_DIR/cookies-a.txt"
JB="$TMP_DIR/cookies-b.txt"
JC="$TMP_DIR/cookies-c.txt"
BODY="$TMP_DIR/body.json"
FILE_OUT="$TMP_DIR/download.bin"
SSE_OUT="$TMP_DIR/sse.txt"

cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

json_eval() {
  local expr="$1"
  if command -v bun >/dev/null 2>&1; then
    bun -e "const fs = require('fs'); const data = JSON.parse(fs.readFileSync(process.argv[1], 'utf8')); $expr" "$BODY"
  elif command -v node >/dev/null 2>&1; then
    node -e "const fs = require('fs'); const data = JSON.parse(fs.readFileSync(process.argv[1], 'utf8')); $expr" "$BODY"
  elif command -v python3 >/dev/null 2>&1; then
    python3 -c "import json, sys; data = json.load(open(sys.argv[1])); $expr" "$BODY"
  else
    echo "Errore: serve bun, node o python3 per parsare JSON in e2e-sharing.sh" >&2
    exit 1
  fi
}

fail() {
  echo "E2E SHARING FAIL: $*" >&2
  if [ -f "$BODY" ]; then
    echo "--- ultimo corpo di risposta ---" >&2
    head -c 2000 "$BODY" >&2 || true
    echo >&2
  fi
  exit 1
}

HTTP_CODE=""
# call <method> <path> <cookie-jar> [json-body] -> HTTP_CODE, corpo in $BODY
call() {
  local method="$1" url_path="$2" jar="$3" data="${4-}"
  local args=(-sS -o "$BODY" -w "%{http_code}" -b "$jar" -X "$method" "$BASE_URL$url_path")
  if [ -n "$data" ]; then
    args+=(-H "Content-Type: application/json" -d "$data")
  fi
  HTTP_CODE="$(curl "${args[@]}")"
}

check_status() {
  local expected="$1" label="$2"
  if [ "$HTTP_CODE" != "$expected" ]; then
    fail "$label: atteso HTTP $expected, ricevuto $HTTP_CODE"
  fi
}

signup() {
  local email="$1" name="$2" jar="$3" label="$4"
  local code
  code="$(curl -sS -o "$BODY" -w "%{http_code}" \
    -X POST "$BASE_URL/api/auth/sign-up/email" \
    -H "Content-Type: application/json" \
    -H "Origin: $BASE_URL" \
    -H "x-invite-code: $INVITE_CODE" \
    -c "$jar" \
    -d "{\"email\":\"$email\",\"password\":\"$E2E_PASSWORD\",\"name\":\"$name\"}")"
  if [ "$code" != "200" ]; then
    echo "  signup $label HTTP $code, provo sign-in..."
    code="$(curl -sS -o "$BODY" -w "%{http_code}" \
      -X POST "$BASE_URL/api/auth/sign-in/email" \
      -H "Content-Type: application/json" \
      -H "Origin: $BASE_URL" \
      -c "$jar" \
      -d "{\"email\":\"$email\",\"password\":\"$E2E_PASSWORD\"}")"
  fi
  [ "$code" = "200" ] || fail "auth $label fallita (HTTP $code)"
}

# send_message <jar> <chatId> <testo> — manda un messaggio e consuma tutto lo stream SSE.
send_message() {
  local jar="$1" chat_id="$2" content="$3"
  local payload
  payload="$(bun -e 'console.log(JSON.stringify({ content: process.argv[1] }))' "$content")"
  curl -fsS -N -b "$jar" \
    -X POST "$BASE_URL/api/chats/$chat_id/messages" \
    -H "Content-Type: application/json" \
    -d "$payload" > "$SSE_OUT"
  grep -q "^event: turn_end" "$SSE_OUT" || {
    echo "Manca event: turn_end nello stream SSE" >&2
    head -c 2000 "$SSE_OUT" >&2 || true
    exit 1
  }
}

echo "[1/11] Healthcheck $BASE_URL/api/health"
HEALTH="$(curl -fsS "$BASE_URL/api/health")"
echo "  -> $HEALTH"

echo "[2/11] Registra A, B e C"
signup "$A_EMAIL" "$A_NAME" "$JA" "A"
signup "$B_EMAIL" "$B_NAME" "$JB" "B"
signup "$C_EMAIL" "$C_NAME" "$JC" "C"
echo "  -> $A_EMAIL, $B_EMAIL, $C_EMAIL"

echo "[3/11] A sceglie B fra gli utenti registrati (GET /api/v1/users)"
call GET "/api/v1/users" "$JA"
check_status 200 "GET /api/v1/users (A)"
B_ID="$(json_eval "
  const found = (data.users || []).find((u) => u.email === '$B_EMAIL');
  if (!found) { console.error('B non trovato fra gli utenti'); process.exit(1); }
  console.log(found.id);
")"
echo "  -> B userId=$B_ID"

echo "[4/11] A crea l'istanza «Cracovia con Marco» dall'app Viaggi"
call POST "/api/v1/instances" "$JA" '{"appId":"trips","name":"Cracovia con Marco","agentIds":["planner"]}'
check_status 201 "POST /api/v1/instances (A)"
INSTANCE_ID="$(json_eval "
  if (data.appId !== 'trips' || data.name !== 'Cracovia con Marco' || data.role !== 'owner') {
    console.error('istanza inattesa:', JSON.stringify(data)); process.exit(1);
  }
  if (!data.agents || data.agents[0]?.agentId !== 'planner') {
    console.error('il Pianificatore non è sull\'istanza'); process.exit(1);
  }
  console.log(data.id);
")"
echo "  -> instanceId=$INSTANCE_ID"

echo "[5/11] A aggiunge B; B vede l'istanza in GET /api/v1/instances?app=trips"
call POST "/api/v1/instances/$INSTANCE_ID/members" "$JA" "{\"userId\":\"$B_ID\"}"
check_status 201 "POST members (A aggiunge B)"
call GET "/api/v1/instances?app=trips" "$JB"
check_status 200 "GET /api/v1/instances?app=trips (B)"
json_eval "
  const hit = (data.instances || []).find((i) => i.id === '$INSTANCE_ID');
  if (!hit) { console.error('B non vede l\'istanza'); process.exit(1); }
  if (hit.name !== 'Cracovia con Marco' || hit.role !== 'member') {
    console.error('istanza di B inattesa:', JSON.stringify(hit)); process.exit(1);
  }
" || fail "B non vede l'istanza condivisa"
echo "  -> B vede «Cracovia con Marco» (role=member)"

echo "[6/11] A apre la chat dell'istanza; anche B la vede"
call POST "/api/apps/trips/chats" "$JA" "{\"instanceId\":\"$INSTANCE_ID\",\"agentId\":\"planner\"}"
check_status 201 "POST /api/apps/trips/chats (A)"
CHAT_ID="$(json_eval "if (!data.id) process.exit(1); console.log(data.id);")"
call GET "/api/apps/trips/chats?instance=$INSTANCE_ID" "$JB"
check_status 200 "GET chat dell'istanza (B)"
json_eval "
  if (!(data || []).some((c) => c.id === '$CHAT_ID')) {
    console.error('B non vede la chat dell\'istanza'); process.exit(1);
  }
" || fail "B non vede la chat condivisa"
echo "  -> chatId=$CHAT_ID"

echo "[7/11] A e B scrivono nella stessa chat: ogni bolla ha il suo autore"
send_message "$JA" "$CHAT_ID" "Ciao Marco, organizziamo Cracovia?"
send_message "$JB" "$CHAT_ID" "Perfetto, ci sto!"
call GET "/api/chats/$CHAT_ID/messages" "$JA"
check_status 200 "GET messages (A)"
json_eval "
  const bolle = (data.messages || []).filter((m) => m.role === 'user');
  const testi = bolle.map((m) => m.content);
  if (testi[0] !== 'Ciao Marco, organizziamo Cracovia?' || testi[1] !== 'Perfetto, ci sto!') {
    console.error('bolle utente inattese:', JSON.stringify(testi)); process.exit(1);
  }
  if (bolle[0].author?.name !== '$A_NAME' || bolle[0].author?.username === '') {
    console.error('autore della prima bolla errato:', JSON.stringify(bolle[0].author)); process.exit(1);
  }
  if (bolle[1].author?.name !== '$B_NAME') {
    console.error('autore della seconda bolla errato:', JSON.stringify(bolle[1].author)); process.exit(1);
  }
  const assistente = (data.messages || []).find((m) => m.role === 'assistant');
  if (!assistente || assistente.author !== undefined) {
    console.error('la bolla dell\'agente non deve avere autore'); process.exit(1);
  }
" || fail "bolle senza autore"
call GET "/api/chats/$CHAT_ID/messages" "$JB"
check_status 200 "GET messages (B)"
json_eval "
  const bolle = (data.messages || []).filter((m) => m.role === 'user');
  const mie = bolle.filter((m) => m.author && m.author.id === '$B_ID');
  const altrui = bolle.filter((m) => m.author && m.author.id !== '$B_ID');
  if (mie.length !== 1 || mie[0].content !== 'Perfetto, ci sto!') {
    console.error('le bolle proprie di B non tornano'); process.exit(1);
  }
  if (altrui.length !== 1 || altrui[0].author?.name !== '$A_NAME') {
    console.error('la bolla di A vista da B non torna:', JSON.stringify(altrui)); process.exit(1);
  }
" || fail "B non distingue le proprie bolle da quelle di A"
echo "  -> autori: $A_NAME e $B_NAME (avatar: iniziali)"

echo "[8/11] A chiede «aggiungi una tappa a Roma»: il Pianificatore propone, B conferma"
send_message "$JA" "$CHAT_ID" "aggiungi una tappa a Roma"
call GET "/api/chats/$CHAT_ID/messages" "$JA"
check_status 200 "GET messages dopo la proposta (A)"
ACTION_ID="$(json_eval "
  const pending = (data.actions || []).find((a) => a.status === 'pending');
  if (!pending) { console.error('nessuna proposta in attesa'); process.exit(1); }
  if (pending.actionType !== 'trips.itinerary') {
    console.error('actionType inatteso:', pending.actionType); process.exit(1);
  }
  if (pending.proposedBy?.name !== '$A_NAME') {
    console.error('proposedBy errato:', JSON.stringify(pending.proposedBy)); process.exit(1);
  }
  if (pending.decidedBy) { console.error('decidedBy già valorizzato'); process.exit(1); }
  console.log(pending.id);
")"
CONFIRM_BODY="$(json_eval "
  const pending = (data.actions || []).find((a) => a.status === 'pending');
  console.log(JSON.stringify({ payload: pending.payload, requestId: 'e2e-sharing-b' }));
")"
echo "  -> proposta $ACTION_ID (proposto da $A_NAME)"

# C (terzo utente) non può confermare: 404.
call POST "/api/actions/$ACTION_ID/confirm" "$JC" "$CONFIRM_BODY"
check_status 404 "C conferma la proposta di A (deve essere 404)"

call POST "/api/actions/$ACTION_ID/confirm" "$JB" "$CONFIRM_BODY"
check_status 200 "B conferma la proposta di A"
json_eval "
  if (data.status !== 'confirmed') { console.error('status:', data.status); process.exit(1); }
  if (data.proposedBy?.name !== '$A_NAME') {
    console.error('proposedBy errato:', JSON.stringify(data.proposedBy)); process.exit(1);
  }
  if (data.decidedBy?.name !== '$B_NAME') {
    console.error('decidedBy errato:', JSON.stringify(data.decidedBy)); process.exit(1);
  }
  if (!data.decidedAt) { console.error('decidedAt mancante'); process.exit(1); }
" || fail "la conferma di B non riporta i nomi giusti"
echo "  -> confermata da $B_NAME (proposto da $A_NAME · confermato da $B_NAME)"

call GET "/api/trips/days?instance=$INSTANCE_ID" "$JA"
check_status 200 "GET /api/trips/days (A)"
DAY_ID="$(json_eval "
  if (!Array.isArray(data) || data.length !== 1) {
    console.error('giorni inattesi:', JSON.stringify(data)); process.exit(1);
  }
  console.log(data[0].id);
")"
call GET "/api/trips/stages?instance=$INSTANCE_ID" "$JB"
check_status 200 "GET /api/trips/stages (B)"
STAGE_ID="$(json_eval "
  if (!Array.isArray(data) || data.length !== 1) {
    console.error('tappe inattese:', JSON.stringify(data)); process.exit(1);
  }
  if (data[0].activityTitle !== 'Passeggiata a Roma') {
    console.error('tappa inattesa:', JSON.stringify(data[0])); process.exit(1);
  }
  if (data[0].lat !== 41.9028 || data[0].lng !== 12.4964) {
    console.error('coordinate perse:', JSON.stringify(data[0])); process.exit(1);
  }
  console.log(data[0].id);
")"
echo "  -> giorno $DAY_ID, tappa $STAGE_ID visibile a entrambi"

echo "[9/11] Un documento del viaggio: il file sta nel workspace dell'istanza"
printf 'biglietto aereo condiviso' > "$TMP_DIR/biglietto.txt"
UPLOAD_CODE="$(cd "$TMP_DIR" && curl -sS -o "$BODY" -w "%{http_code}" -b "$JA" \
  -F "file=@biglietto.txt;type=text/plain" \
  "$BASE_URL/api/workspace/upload?appId=trips&agentId=planner&instanceId=$INSTANCE_ID")"
[ "$UPLOAD_CODE" = "201" ] || fail "upload nel workspace: HTTP $UPLOAD_CODE"
FILE_PATH="$(json_eval "if (!data.entry?.path) process.exit(1); console.log(data.entry.path);")"
call POST "/api/trips/documents?instance=$INSTANCE_ID" "$JA" \
  "{\"stageId\":\"$STAGE_ID\",\"file\":\"$FILE_PATH\",\"fileName\":\"biglietto.txt\",\"fileType\":\"text/plain\"}"
check_status 201 "POST /api/trips/documents (A)"
DOC_ID="$(json_eval "if (!data.id) process.exit(1); console.log(data.id);")"

call GET "/api/trips/documents?instance=$INSTANCE_ID" "$JB"
check_status 200 "GET /api/trips/documents (B)"
json_eval "
  if (!(data || []).some((d) => d.id === '$DOC_ID')) {
    console.error('B non vede il documento'); process.exit(1);
  }
" || fail "B non vede il documento del viaggio"
DL_CODE="$(curl -sS -o "$FILE_OUT" -w "%{http_code}" -b "$JB" \
  "$BASE_URL/api/trips/documents/$DOC_ID/file?instance=$INSTANCE_ID")"
[ "$DL_CODE" = "200" ] || fail "B scarica il file del documento: HTTP $DL_CODE"
grep -q "biglietto aereo condiviso" "$FILE_OUT" || fail "contenuto del file scaricato inatteso"
echo "  -> documento $DOC_ID e file $FILE_PATH visibili a B"

echo "[10/11] B non può amministrare (403); C non vede nulla e non indovina gli id (404)"
call DELETE "/api/v1/instances/$INSTANCE_ID" "$JB"
check_status 403 "B cancella l'istanza"
call GET "/api/v1/instances/$INSTANCE_ID/members" "$JB"
check_status 200 "GET members (B)"
A_ID="$(json_eval "
  const owner = (data.members || []).find((m) => m.role === 'owner');
  if (!owner) { console.error('titolare non trovato'); process.exit(1); }
  console.log(owner.userId);
")"
call DELETE "/api/v1/instances/$INSTANCE_ID/members/$A_ID" "$JB"
check_status 403 "B toglie A dall'istanza"
call PATCH "/api/v1/instances/$INSTANCE_ID" "$JB" '{"name":"Viaggio di Bob"}'
check_status 403 "B rinomina l'istanza"

# C: non vede l'istanza e riceve 404 su ogni rotta, indovinando gli id.
call GET "/api/v1/instances" "$JC"
check_status 200 "GET instances (C)"
json_eval "
  if ((data.instances || []).length !== 0) {
    console.error('C vede istanze che non sono sue'); process.exit(1);
  }
" || fail "C vede l'istanza di A"
stranger_fail() {
  local code="$1" label="$2"
  [ "$code" = "404" ] || fail "C — $label: atteso 404, ricevuto $code"
}
check_c() {
  local method="$1" url_path="$2" data="${3-}"
  call "$method" "$url_path" "$JC" "$data"
  stranger_fail "$HTTP_CODE" "$method $url_path"
}
check_c GET "/api/v1/instances/$INSTANCE_ID/members"
check_c PATCH "/api/v1/instances/$INSTANCE_ID" '{"name":"rubata"}'
check_c DELETE "/api/v1/instances/$INSTANCE_ID"
check_c GET "/api/chats/$CHAT_ID/messages"
check_c POST "/api/chats/$CHAT_ID/messages" '{"content":"intruso"}'
check_c GET "/api/trips/days?instance=$INSTANCE_ID"
check_c GET "/api/trips/stages?instance=$INSTANCE_ID"
check_c GET "/api/trips/documents?instance=$INSTANCE_ID"
check_c GET "/api/trips/documents/$DOC_ID/file?instance=$INSTANCE_ID"
check_c POST "/api/actions/$ACTION_ID/reject"
check_c GET "/workspace/file?appId=trips&agentId=planner&instanceId=$INSTANCE_ID&path=$FILE_PATH"
echo "  -> B 403 su cancellazione/rimozione; C 404 su tutte le rotte dell'istanza"

echo "[11/11] A toglie B: per B spariscono istanza, chat, dati e file"
call DELETE "/api/v1/instances/$INSTANCE_ID/members/$B_ID" "$JA"
check_status 200 "A toglie B"
call GET "/api/v1/instances?app=trips" "$JB"
check_status 200 "GET instances (B dopo la rimozione)"
json_eval "
  if ((data.instances || []).length !== 0) {
    console.error('B vede ancora l\'istanza'); process.exit(1);
  }
" || fail "B vede ancora l'istanza dopo essere stato tolto"
check_b() {
  local method="$1" url_path="$2" data="${3-}"
  call "$method" "$url_path" "$JB" "$data"
  [ "$HTTP_CODE" = "404" ] || fail "B (tolto) — $method $url_path: atteso 404, ricevuto $HTTP_CODE"
}
check_b GET "/api/chats/$CHAT_ID/messages"
check_b POST "/api/chats/$CHAT_ID/messages" '{"content":"ci sono?"}'
check_b GET "/api/trips/days?instance=$INSTANCE_ID"
check_b GET "/api/trips/stages?instance=$INSTANCE_ID"
check_b GET "/api/trips/documents?instance=$INSTANCE_ID"
check_b GET "/api/trips/documents/$DOC_ID/file?instance=$INSTANCE_ID"
check_b GET "/workspace/file?appId=trips&agentId=planner&instanceId=$INSTANCE_ID&path=$FILE_PATH"

# Per A il viaggio resta intero (giorno, tappa, documento) e i messaggi di B restano.
call GET "/api/trips/stages?instance=$INSTANCE_ID" "$JA"
check_status 200 "GET stages (A dopo la rimozione di B)"
json_eval "
  if (!(data || []).some((s) => s.id === '$STAGE_ID')) {
    console.error('la tappa è sparita per A'); process.exit(1);
  }
" || fail "la tappa è sparita anche per A"
call GET "/api/chats/$CHAT_ID/messages" "$JA"
check_status 200 "GET messages (A dopo la rimozione di B)"
json_eval "
  const bolla = (data.messages || []).find((m) => m.content === 'Perfetto, ci sto!');
  if (!bolla || bolla.author?.name !== '$B_NAME') {
    console.error('la bolla di B non è rimasta con il suo nome'); process.exit(1);
  }
" || fail "la bolla di B non è rimasta"

echo "E2E SHARING PASS: due membri, un viaggio, un agente, gli stessi dati (poi l'uscita) — $BASE_URL"
