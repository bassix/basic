#!/bin/bash
# Every call that bin/backup.sh makes with SQLite fails once (#2284).
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/tests/fixtures/storage-fail-backup.sh"
if "$OBJ_PHP" -r 'exit(class_exists("SQLite3") ? 0 : 1);'; then
  # Exercise both the table lookup and the row probe on an unseeded installation.
  "$OBJ_PHP" -r '$d = new SQLite3($argv[1]); $d->exec("CREATE TABLE doctrine_migration_versions(version TEXT); INSERT INTO doctrine_migration_versions VALUES (\"V1\"); CREATE TABLE contact_deletion(id INT); CREATE TABLE operators(id INT)");' "$OBJ/app.sqlite"
  backup() { BACKUP_SQLITE_FILE=$OBJ/app.sqlite run limited "$T_ROOT/bin/backup.sh" --db sqlite; }
  named=nothing least=7
  fail_table 'backup, SQLite, and the last one has named nothing' live backup complete "$harmless"
else
  pass 'SKIP the table with SQLite: PHP has no SQLite3 here' # counted, or the suite would be red for that alone
fi
finish
