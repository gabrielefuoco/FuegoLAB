#!/usr/bin/env bash
set -euo pipefail

# Backup automatico di Personal OS (SQLite WAL-safe + sessions/ e covers/).
# Nota: eseguito sul mate dal timer systemd personal-os-backup.timer.
# Non include .env ne' pi-home/ (nessun segreto nel backup).

HOST_APP_DIR="${HOST_APP_DIR:-/srv/personal-os}"
HOST_DATA_DIR="${HOST_DATA_DIR:-$HOST_APP_DIR/data}"
BACKUP_ROOT="${BACKUP_ROOT:-$HOST_APP_DIR/backups}"
DAILY_DIR="$BACKUP_ROOT/daily"
WEEKLY_DIR="$BACKUP_ROOT/weekly"

# Politica di rotazione: ultime 7 copie giornaliere + ultime 4 settimanali (domenica)
DAILY_KEEP="${DAILY_KEEP:-7}"
WEEKLY_KEEP="${WEEKLY_KEEP:-4}"

# Remote rclone (non configurato: vedi blocco commentato in fondo e skill backup-drive)
# BACKUP_REMOTE="${BACKUP_REMOTE:-gdrive:personal-os-backups}"

STAMP="$(date -u +%Y-%m-%d_%H%M%S)"
WEEKDAY="$(date -u +%u)"

log() {
  local level="$1"
  shift
  local msg="[$(date -u +%Y-%m-%dT%H:%M:%SZ)] [$level] $*"
  if [ "$level" = "ERROR" ]; then
    printf '%s\n' "$msg" >&2
  else
    printf '%s\n' "$msg"
  fi
  # Se lanciato a mano (fuori da systemd), invia anche al journal
  if [ -z "${INVOCATION_ID:-}" ] && command -v logger >/dev/null 2>&1; then
    logger -t personal-os-backup "[$level] $*" || true
  fi
}

cleanup_tmp() {
  rm -f "$DAILY_DIR/.app-$STAMP.db.tmp" "$DAILY_DIR/.files-$STAMP.tar.gz.tmp" 2>/dev/null || true
}

on_error() {
  local line="$1"
  cleanup_tmp
  log ERROR "Backup fallito alla riga $line"
  exit 1
}
trap 'on_error $LINENO' ERR

command -v sqlite3 >/dev/null 2>&1 || { log ERROR "sqlite3 non trovato sull'host"; exit 1; }
command -v tar >/dev/null 2>&1 || { log ERROR "tar non trovato sull'host"; exit 1; }

DB_SRC="$HOST_DATA_DIR/app.db"
if [ ! -f "$DB_SRC" ]; then
  log ERROR "Database non trovato: $DB_SRC"
  exit 1
fi

mkdir -p "$DAILY_DIR" "$WEEKLY_DIR"

TMP_DB="$DAILY_DIR/.app-$STAMP.db.tmp"
FINAL_DB="$DAILY_DIR/app-$STAMP.db"
TMP_TAR="$DAILY_DIR/.files-$STAMP.tar.gz.tmp"
FINAL_TAR="$DAILY_DIR/files-$STAMP.tar.gz"

# 1. Snapshot consistente del DB SQLite in modalita' WAL (T0)
log INFO "Avvio sqlite3 .backup da $DB_SRC"
sqlite3 "$DB_SRC" ".timeout 10000" ".backup '$TMP_DB'"
INTEGRITY="$(sqlite3 "$TMP_DB" "PRAGMA integrity_check;")"
if [ "$INTEGRITY" != "ok" ]; then
  log ERROR "Integrity check fallito sul backup DB: $INTEGRITY"
  exit 1
fi
mv "$TMP_DB" "$FINAL_DB"
DB_SIZE="$(wc -c < "$FINAL_DB" | tr -d ' ')"
log INFO "DB salvato: $FINAL_DB (${DB_SIZE} bytes, integrity=ok)"

# 2. Archivio sessions/ e covers/ (T1: possibili righe senza file per cancellazioni tra T0 e T1)
TAR_TARGETS=()
[ -d "$HOST_DATA_DIR/sessions" ] && TAR_TARGETS+=("sessions")
[ -d "$HOST_DATA_DIR/covers" ] && TAR_TARGETS+=("covers")

if [ "${#TAR_TARGETS[@]}" -eq 0 ]; then
  log ERROR "Nessuna directory sessions/ o covers/ trovata in $HOST_DATA_DIR"
  exit 1
fi

log INFO "Archiviazione tar (${TAR_TARGETS[*]}) da $HOST_DATA_DIR"
tar -czf "$TMP_TAR" -C "$HOST_DATA_DIR" "${TAR_TARGETS[@]}"
tar -tzf "$TMP_TAR" >/dev/null
mv "$TMP_TAR" "$FINAL_TAR"
TAR_SIZE="$(wc -c < "$FINAL_TAR" | tr -d ' ')"
log INFO "Archivio salvato: $FINAL_TAR (${TAR_SIZE} bytes)"

# 3. Copia settimanale la domenica (weekday=7) o se weekly/ e' vuoto (primo bootstrap)
if [ "$WEEKDAY" = "7" ] || [ -z "$(find "$WEEKLY_DIR" -maxdepth 1 -name 'app-*.db' -print -quit)" ]; then
  ln -f "$FINAL_DB" "$WEEKLY_DIR/app-$STAMP.db" 2>/dev/null || cp -p "$FINAL_DB" "$WEEKLY_DIR/app-$STAMP.db"
  ln -f "$FINAL_TAR" "$WEEKLY_DIR/files-$STAMP.tar.gz" 2>/dev/null || cp -p "$FINAL_TAR" "$WEEKLY_DIR/files-$STAMP.tar.gz"
  log INFO "Copia settimanale registrata in $WEEKLY_DIR ($STAMP)"
fi

# 4. Rotazione (mantiene le ultime DAILY_KEEP giornaliere e WEEKLY_KEEP settimanali)
rotate_dir() {
  local dir="$1"
  local pattern="$2"
  local keep="$3"
  mapfile -t old_files < <(find "$dir" -maxdepth 1 -type f -name "$pattern" -printf '%f\n' | sort -r | tail -n +"$((keep + 1))")
  for f in "${old_files[@]}"; do
    rm -f "$dir/$f"
    log INFO "Rotazione: rimosso $dir/$f"
  done
}

rotate_dir "$DAILY_DIR" "app-*.db" "$DAILY_KEEP"
rotate_dir "$DAILY_DIR" "files-*.tar.gz" "$DAILY_KEEP"
rotate_dir "$WEEKLY_DIR" "app-*.db" "$WEEKLY_KEEP"
rotate_dir "$WEEKLY_DIR" "files-*.tar.gz" "$WEEKLY_KEEP"

# 5. Invio off-site su remote rclone (DISABILITATO: nessun remote configurato sul mate)
# Per abilitare l'invio su Google Drive:
#   1) Configura il remote sul mate seguendo la skill `backup-drive` (es. `gdrive:`).
#   2) Imposta BACKUP_REMOTE=gdrive:personal-os-backups in /srv/personal-os/.env.
#   3) Decommenta il blocco seguente:
#
# if [ -n "${BACKUP_REMOTE:-}" ]; then
#   command -v rclone >/dev/null 2>&1 || { log ERROR "rclone non trovato"; exit 1; }
#   log INFO "Upload rclone verso $BACKUP_REMOTE"
#   rclone copy "$FINAL_DB" "$BACKUP_REMOTE/daily/" --retries 3 --low-level-retries 5
#   rclone copy "$FINAL_TAR" "$BACKUP_REMOTE/daily/" --retries 3 --low-level-retries 5
#   if [ "$WEEKDAY" = "7" ]; then
#     rclone copy "$WEEKLY_DIR/app-$STAMP.db" "$BACKUP_REMOTE/weekly/" --retries 3 --low-level-retries 5
#     rclone copy "$WEEKLY_DIR/files-$STAMP.tar.gz" "$BACKUP_REMOTE/weekly/" --retries 3 --low-level-retries 5
#   fi
#   log INFO "Upload rclone completato"
# fi

log INFO "Backup completato con successo (stamp=$STAMP)"
