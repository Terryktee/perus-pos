#!/bin/sh
# Runs in the `backup` service.  now | every-day | check
#   docker compose -f infra/compose.yml exec backup sh /scripts/backup.sh now
set -eu
now() {
  name=$(date -u +%Y%m%d-%H%M%S)
  work=/backups/.making-$name
  mkdir -p "$work"
  pg_dump --format=custom --compress=6 --file="$work/database.dump"
  # Proves the file can be read from end to end; restore.sh proves it can be loaded.
  pg_restore --list "$work/database.dump" > /dev/null
  tar -C /data -czf "$work/files.tar.gz" media private
  (cd "$work" && sha256sum database.dump files.tar.gz > SHA256SUMS)
  mv "$work" "/backups/$name"
  touch /backups/.last
  find /backups -mindepth 1 -maxdepth 1 -type d -name '2*' -mtime "+${KEEP_DAYS:-30}" -exec rm -r {} +
  echo "Backup $name is complete: $(du -sh "/backups/$name" | cut -f1)"
}
case "${1:-now}" in
  now) now ;;
  every-day)
    while :; do
      # A process of its own: `set -e` does not stop at an error on the left of ||.
      sh "$0" now || echo "THE BACKUP FAILED" >&2
      sleep 86400 & wait $!
    done ;;
  check) [ -n "$(find /backups/.last -mmin -1560)" ] ;; # 26 hours
  *) echo "Usage: $0 now|every-day|check" >&2; exit 2 ;;
esac
