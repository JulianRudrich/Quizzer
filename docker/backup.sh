#!/usr/bin/env bash
# Nightly backup of the database and uploaded media into a restic repository
# (e.g. a Hetzner Storage Box). Setup and restore: docs/runbook.md
#
#   crontab (root):  15 3 * * * /opt/quizzer/docker/backup.sh >> /var/log/quizzer-backup.log 2>&1
#
# Reads RESTIC_REPOSITORY and RESTIC_PASSWORD_FILE from /etc/quizzer-backup.env.
set -euo pipefail

cd "$(dirname "$0")/.."

ENV_FILE=${BACKUP_ENV_FILE:-/etc/quizzer-backup.env}
if [[ -f "$ENV_FILE" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a
fi
: "${RESTIC_REPOSITORY:?RESTIC_REPOSITORY is not set}"
: "${RESTIC_PASSWORD_FILE:?RESTIC_PASSWORD_FILE is not set}"

STAGING=${BACKUP_STAGING:-/var/backups/quizzer}
mkdir -p "$STAGING"
chmod 700 "$STAGING"

echo "[$(date -Is)] dumping database"
docker compose exec -T postgres pg_dump -U quizzer -d quizzer -Fc > "$STAGING/quizzer.dump.tmp"
mv "$STAGING/quizzer.dump.tmp" "$STAGING/quizzer.dump"

MEDIA_DIR=$(docker volume inspect --format '{{ .Mountpoint }}' quizzer_media)

echo "[$(date -Is)] uploading to restic"
restic backup --tag quizzer "$STAGING/quizzer.dump" "$MEDIA_DIR"
restic forget --tag quizzer --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune

# Verify a slice of the stored data every Sunday.
if [[ "$(date +%u)" == "7" ]]; then
  restic check --read-data-subset=5%
fi
echo "[$(date -Is)] backup done"
