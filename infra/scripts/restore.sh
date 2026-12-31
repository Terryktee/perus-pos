#!/bin/sh
# Restores a backup.
#   restore.sh test 20261230-010000    loads it into a database beside the real one, counts, and removes it again
#   restore.sh REPLACE 20261230-010000 replaces all data. Stop api and worker first.
# Run from the server:
#   docker compose -f infra/compose.yml run --rm --entrypoint sh backup /scripts/restore.sh test <name>
set -eu
[ $# -eq 2 ] || { sed -n '2,6p' "$0" >&2; exit 2; }
from=/backups/$2
(cd "$from" && sha256sum -c SHA256SUMS)
case "$1" in
  test)
    dropdb --if-exists --maintenance-db=postgres perus_restore_test
    createdb --maintenance-db=postgres perus_restore_test
    trap 'dropdb --if-exists --maintenance-db=postgres perus_restore_test' EXIT
    pg_restore --exit-on-error --no-owner --dbname=perus_restore_test "$from/database.dump"
    psql -d perus_restore_test -c "SELECT (SELECT count(*) FROM businesses_business) AS businesses, (SELECT count(*) FROM sales_transaction) AS sales, (SELECT max(occurred_at) FROM sales_transaction) AS newest_sale"
    tar -tzf "$from/files.tar.gz" > /dev/null
    echo "The backup is good." ;;
  REPLACE)
    pg_restore --exit-on-error --no-owner --clean --if-exists --single-transaction --dbname=perus "$from/database.dump"
    echo "The database is restored. For the files:"
    echo "  docker compose -f infra/compose.yml run --rm --user 0 --entrypoint sh -v <backups>:/backups:ro api -c 'tar -C /data -xzf /backups/$2/files.tar.gz'" ;;
  *) echo "First word: test or REPLACE" >&2; exit 2 ;;
esac
