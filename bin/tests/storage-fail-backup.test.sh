#!/bin/bash
# Every call that bin/backup.sh makes on a developer machine with MariaDB fails once (#2284). --container is in storage-fail-backup-container,
# SQLite in storage-fail-backup-sqlite.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/tests/fixtures/storage-fail-backup.sh"
least=4 # and the new one
fail_table 'backup, MariaDB' live backup complete "$harmless"
finish
